-- Générations à partir d'un document lu (STU-030, ADR-0013) : le quiz.
-- studia_start_generation reçoit le document : l'ancienne signature est retirée pour qu'il n'en
-- reste qu'une. Le corps est celui de la migration 0014, plus le contrôle du document.
--   SG007 document indisponible (inconnu, à quelqu'un d'autre, pas encore lu, supprimé).
DROP FUNCTION studia_start_generation(generation_type, text, boolean);--> statement-breakpoint
CREATE FUNCTION studia_start_generation(
  p_type generation_type, p_input text, p_exam boolean DEFAULT false, p_document uuid DEFAULT NULL)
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
  -- Seuls les types servis aujourd'hui. Un quiz part d'un document, sans énoncé ; une solution
  -- ou un exercice guidé part d'un énoncé, sans document. Le mode examen n'existe que pour le
  -- tuteur.
  IF p_type IS NULL OR p_type NOT IN ('solution', 'tutor', 'quiz')
     OR (coalesce(p_exam, false) AND p_type <> 'tutor') THEN
    RAISE EXCEPTION 'demande invalide' USING ERRCODE = 'SG004';
  END IF;
  IF p_type = 'quiz' THEN
    IF p_document IS NULL OR p_input IS NOT NULL THEN
      RAISE EXCEPTION 'demande invalide' USING ERRCODE = 'SG004';
    END IF;
  ELSIF p_document IS NOT NULL OR p_input IS NULL OR char_length(btrim(p_input)) = 0
        OR char_length(p_input) > 4000 THEN
    RAISE EXCEPTION 'énoncé invalide' USING ERRCODE = 'SG004';
  END IF;

  -- Un seul démarrage à la fois par élève : sans ce verrou, deux requêtes simultanées
  -- liraient le même solde et réserveraient chacune le dernier crédit.
  PERFORM 1 FROM public.users WHERE id = v_user FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'accès complet requis' USING ERRCODE = 'SG003';
  END IF;

  -- Le document doit être à l'élève et déjà lu. Même réponse pour « inconnu », « à quelqu'un
  -- d'autre » et « pas encore lu » : on ne révèle pas l'existence d'un document.
  IF p_document IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.documents d
        WHERE d.id = p_document AND d.owner_id = v_user
          AND d.status = 'ready' AND d.deleted_at IS NULL)
  THEN
    RAISE EXCEPTION 'document indisponible' USING ERRCODE = 'SG007';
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
  INSERT INTO public.generations (user_id, type, model, input, exam_mode, document_id)
  VALUES (v_user, p_type, 'pending', p_input, coalesce(p_exam, false), p_document)
  RETURNING id INTO v_id;

  INSERT INTO public.credit_ledger (user_id, delta, reason, idempotency_key, generation_id)
  VALUES (v_user, -v_cost, 'reservation', 'reserve:' || v_id, v_id);

  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION studia_start_generation(generation_type, text, boolean, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studia_start_generation(generation_type, text, boolean, uuid) TO studia_app;
