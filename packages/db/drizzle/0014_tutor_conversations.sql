ALTER TABLE "generations" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "generations" ADD COLUMN "exam_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_conversation_id_generations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."generations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "generations_conversation_idx" ON "generations" USING btree ("conversation_id","created_at") WHERE "generations"."conversation_id" is not null;--> statement-breakpoint

-- Tuteur et mode examen (STU-024, ADR-0009).
-- studia_start_generation reçoit le mode examen : l'ancienne signature est retirée pour qu'il
-- n'en reste qu'une. Le corps est celui de la migration 0013, plus le contrôle du type et la
-- colonne exam_mode. Le premier tour d'un exercice guidé passe par ici et réserve le crédit.
DROP FUNCTION studia_start_generation(generation_type, text);--> statement-breakpoint
CREATE FUNCTION studia_start_generation(
  p_type generation_type, p_input text, p_exam boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_cost CONSTANT integer := 1;
  v_max_active CONSTANT integer := 3;
  v_grant integer;
  v_month CONSTANT text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM');
  v_balance bigint;
  v_id uuid;
BEGIN
  IF v_user IS NULL OR NOT public.studia_current_user_has_full_access() THEN
    RAISE EXCEPTION 'accès complet requis' USING ERRCODE = 'SG003';
  END IF;
  -- Seuls les types servis aujourd'hui ; le mode examen n'existe que pour le tuteur.
  IF p_type IS NULL OR p_type NOT IN ('solution', 'tutor')
     OR (coalesce(p_exam, false) AND p_type <> 'tutor')
     OR p_input IS NULL OR char_length(btrim(p_input)) = 0
     OR char_length(p_input) > 4000 THEN
    RAISE EXCEPTION 'énoncé invalide' USING ERRCODE = 'SG004';
  END IF;

  -- Un seul démarrage à la fois par élève : sans ce verrou, deux requêtes simultanées
  -- liraient le même solde et réserveraient chacune le dernier crédit.
  PERFORM 1 FROM public.users WHERE id = v_user FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'accès complet requis' USING ERRCODE = 'SG003';
  END IF;

  IF (SELECT count(*) FROM public.generations
      WHERE user_id = v_user AND status IN ('queued', 'running')
        AND created_at > now() - interval '15 minutes') >= v_max_active THEN
    RAISE EXCEPTION 'trop de générations en cours' USING ERRCODE = 'SG001';
  END IF;

  -- Crédits du mois : ceux de l'abonnement actif, sinon ceux de l'offre gratuite. Accordés à la
  -- première génération du mois (clé d'idempotence par élève et par mois, en UTC).
  SELECT coalesce(
    (SELECT max(p.monthly_credits) FROM public.subscriptions s
       JOIN public.plans p ON p.id = s.plan_id
      WHERE s.user_id = v_user AND s.status IN ('active', 'trialing')),
    (SELECT p.monthly_credits FROM public.plans p WHERE p.code = 'free'),
    0)
  INTO v_grant;
  IF v_grant > 0 AND NOT EXISTS (
       SELECT 1 FROM public.credit_ledger WHERE idempotency_key = 'grant:' || v_user || ':' || v_month)
  THEN
    -- Remise à zéro : ce qui reste du mois précédent est retiré avant le nouvel octroi. Le
    -- verrou pris plus haut garantit qu'un seul démarrage de l'élève passe ici à la fois.
    SELECT coalesce(sum(delta), 0) INTO v_balance
    FROM public.credit_ledger WHERE user_id = v_user;
    IF v_balance > 0 THEN
      INSERT INTO public.credit_ledger (user_id, delta, reason, idempotency_key)
      VALUES (v_user, -v_balance, 'expiry', 'expire:' || v_user || ':' || v_month)
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
    INSERT INTO public.credit_ledger (user_id, delta, reason, idempotency_key)
    VALUES (v_user, v_grant, 'monthly_grant', 'grant:' || v_user || ':' || v_month)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  SELECT coalesce(sum(delta), 0) INTO v_balance
  FROM public.credit_ledger WHERE user_id = v_user;
  IF v_balance < v_cost THEN
    RAISE EXCEPTION 'crédits insuffisants' USING ERRCODE = 'SG002';
  END IF;

  -- Le modèle est choisi par le worker (routeur) : rien de ce que fournit l'appelant ne le fixe.
  INSERT INTO public.generations (user_id, type, model, input, exam_mode)
  VALUES (v_user, p_type, 'pending', p_input, coalesce(p_exam, false))
  RETURNING id INTO v_id;

  INSERT INTO public.credit_ledger (user_id, delta, reason, idempotency_key, generation_id)
  VALUES (v_user, -v_cost, 'reservation', 'reserve:' || v_id, v_id);

  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION studia_start_generation(generation_type, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studia_start_generation(generation_type, text, boolean) TO studia_app;--> statement-breakpoint

-- Message suivant de l'élève dans un exercice guidé : une génération rattachée à la première,
-- sans crédit (un crédit couvre la conversation), dans la limite de 20 messages.
--   SG001 une réponse est déjà en cours · SG003 accès complet requis · SG004 message invalide ·
--   SG005 conversation introuvable (inconnue, à quelqu'un d'autre, premier tour non abouti) ·
--   SG006 limite de messages atteinte.
CREATE FUNCTION studia_continue_generation(p_conversation uuid, p_input text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_max_active CONSTANT integer := 3;
  v_max_replies CONSTANT integer := 20;
  v_max_attempts CONSTANT integer := 30;
  v_replies integer;
  v_attempts integer;
  v_exam boolean;
  v_id uuid;
BEGIN
  IF v_user IS NULL OR NOT public.studia_current_user_has_full_access() THEN
    RAISE EXCEPTION 'accès complet requis' USING ERRCODE = 'SG003';
  END IF;
  IF p_input IS NULL OR char_length(btrim(p_input)) = 0 OR char_length(p_input) > 2000 THEN
    RAISE EXCEPTION 'message invalide' USING ERRCODE = 'SG004';
  END IF;

  -- Même verrou que le démarrage : deux messages simultanés ne passent pas tous les deux.
  PERFORM 1 FROM public.users WHERE id = v_user FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'accès complet requis' USING ERRCODE = 'SG003';
  END IF;

  -- Le premier tour doit être celui de l'élève et avoir abouti : sinon rien à poursuivre.
  SELECT g.exam_mode INTO v_exam
    FROM public.generations g
   WHERE g.id = p_conversation AND g.user_id = v_user AND g.type = 'tutor'
     AND g.conversation_id IS NULL AND g.status = 'succeeded';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation introuvable' USING ERRCODE = 'SG005';
  END IF;

  -- Un message à la fois dans la conversation, et la limite générale par élève.
  IF EXISTS (SELECT 1 FROM public.generations
              WHERE conversation_id = p_conversation AND status IN ('queued', 'running')
                AND created_at > now() - interval '15 minutes')
     OR (SELECT count(*) FROM public.generations
          WHERE user_id = v_user AND status IN ('queued', 'running')
            AND created_at > now() - interval '15 minutes') >= v_max_active THEN
    RAISE EXCEPTION 'une réponse est déjà en cours' USING ERRCODE = 'SG001';
  END IF;

  -- Les messages dont la réponse a échoué ne comptent pas dans les 20 : l'élève peut les
  -- renvoyer. Mais chaque échec a pu appeler le modèle : le total des tentatives est borné aussi.
  SELECT count(*) FILTER (WHERE status <> 'failed'), count(*)
    INTO v_replies, v_attempts
    FROM public.generations WHERE conversation_id = p_conversation;
  IF v_replies >= v_max_replies OR v_attempts >= v_max_attempts THEN
    RAISE EXCEPTION 'limite de messages atteinte' USING ERRCODE = 'SG006';
  END IF;

  INSERT INTO public.generations (user_id, type, model, input, conversation_id, exam_mode)
  VALUES (v_user, 'tutor', 'pending', p_input, p_conversation, v_exam)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION studia_continue_generation(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studia_continue_generation(uuid, text) TO studia_app;
