CREATE INDEX "credit_ledger_user_delta_idx" ON "credit_ledger" USING btree ("user_id","delta");--> statement-breakpoint
CREATE INDEX "generations_active_idx" ON "generations" USING btree ("user_id") WHERE "generations"."status" in ('queued', 'running');--> statement-breakpoint

-- Durcissement de studia_start_generation après revue (STU-023, ADR-0008) :
-- - codes d'erreur propres à la fonction (SG001 à SG004) : un « permission denied » ou une
--   violation de contrainte venus d'ailleurs ne sont plus pris pour un refus métier ;
-- - seules les générations en cours des 15 dernières minutes comptent dans la limite : une
--   génération restée bloquée (worker arrêté en plein travail) ne ferme pas le compte à vie ;
-- - verrou FOR NO KEY UPDATE : il sérialise les démarrages d'un élève sans gêner les écritures
--   qui référencent sa ligne (remboursement par le worker).
--   SG001 trop de générations en cours · SG002 crédits insuffisants ·
--   SG003 accès complet requis · SG004 énoncé invalide.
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
    RAISE EXCEPTION 'accès complet requis' USING ERRCODE = 'SG003';
  END IF;
  IF p_type IS NULL OR p_input IS NULL OR char_length(btrim(p_input)) = 0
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
$$;
