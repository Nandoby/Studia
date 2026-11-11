ALTER TABLE "generations" ADD COLUMN "input" text;--> statement-breakpoint
ALTER TABLE "generations" ADD COLUMN "output" jsonb;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_input_length" CHECK ("generations"."input" is null or char_length("generations"."input") <= 4000);--> statement-breakpoint

-- Démarrage d'une génération (STU-023, ADR-0008). L'API (studia_api → studia_app) n'écrit ni
-- dans generations ni dans le ledger : elle passe par ces fonctions, qui n'agissent que pour
-- l'utilisateur courant (app.user_id) et ne prennent aucun identifiant d'utilisateur en paramètre.

-- Offre gratuite : crédits accordés par mois. Valeur de départ, à revoir avec l'ADR sur l'offre.
INSERT INTO plans (code, monthly_credits) VALUES ('free', 30)
ON CONFLICT ON CONSTRAINT plans_code_unique DO NOTHING;--> statement-breakpoint

-- Contrôle d'accès, crédits du mois, solde, puis création de la génération et réservation d'un
-- crédit, dans la même transaction. Codes d'erreur lus par l'API :
--   42501 accès complet requis · 23514 énoncé invalide · SG001 trop de générations en cours ·
--   SG002 crédits insuffisants.
CREATE OR REPLACE FUNCTION studia_start_generation(p_type generation_type, p_input text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_cost CONSTANT integer := 1;
  v_max_active CONSTANT integer := 3;
  v_grant integer;
  v_balance bigint;
  v_id uuid;
BEGIN
  IF v_user IS NULL OR NOT public.studia_current_user_has_full_access() THEN
    RAISE EXCEPTION 'accès complet requis' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_type IS NULL OR p_input IS NULL OR char_length(btrim(p_input)) = 0
     OR char_length(p_input) > 4000 THEN
    RAISE EXCEPTION 'énoncé invalide' USING ERRCODE = 'check_violation';
  END IF;

  -- Un seul démarrage à la fois par élève : sans ce verrou, deux requêtes simultanées
  -- liraient le même solde et réserveraient chacune le dernier crédit.
  PERFORM 1 FROM public.users WHERE id = v_user FOR UPDATE;

  IF (SELECT count(*) FROM public.generations
      WHERE user_id = v_user AND status IN ('queued', 'running')) >= v_max_active THEN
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
  IF v_grant > 0 THEN
    INSERT INTO public.credit_ledger (user_id, delta, reason, idempotency_key)
    VALUES (v_user, v_grant, 'monthly_grant',
            format('grant:%s:%s', v_user, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')))
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  SELECT coalesce(sum(delta), 0) INTO v_balance
  FROM public.credit_ledger WHERE user_id = v_user;
  IF v_balance < v_cost THEN
    RAISE EXCEPTION 'crédits insuffisants' USING ERRCODE = 'SG002';
  END IF;

  -- Le modèle est choisi par le worker (routeur) : rien de ce que fournit l'appelant ne le fixe.
  INSERT INTO public.generations (user_id, type, model, input)
  VALUES (v_user, p_type, 'pending', p_input)
  RETURNING id INTO v_id;

  INSERT INTO public.credit_ledger (user_id, delta, reason, idempotency_key, generation_id)
  VALUES (v_user, -v_cost, 'reservation', 'reserve:' || v_id, v_id);

  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION studia_start_generation(generation_type, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studia_start_generation(generation_type, text) TO studia_app;--> statement-breakpoint

-- Abandon d'une génération que l'API n'a pas pu mettre en file : échec + remboursement.
-- Seulement la sienne, seulement tant qu'elle est en attente. Renvoie vrai si elle a été abandonnée.
CREATE OR REPLACE FUNCTION studia_abandon_generation(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  UPDATE public.generations
     SET status = 'failed', error = 'enqueue_failed', finished_at = now()
   WHERE id = p_id AND user_id = v_user AND status = 'queued';
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO public.credit_ledger (user_id, delta, reason, idempotency_key, generation_id)
  SELECT l.user_id, -l.delta, 'refund', 'refund:' || p_id, p_id
    FROM public.credit_ledger l
   WHERE l.idempotency_key = 'reserve:' || p_id
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION studia_abandon_generation(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studia_abandon_generation(uuid) TO studia_app;
