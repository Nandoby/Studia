CREATE UNIQUE INDEX "guardian_consents_one_pending_per_user" ON "guardian_consents" USING btree ("user_id") WHERE "guardian_consents"."granted_at" is null and "guardian_consents"."revoked_at" is null and "guardian_consents"."token_hash" is not null;--> statement-breakpoint
CREATE INDEX "guardian_consents_guardian_requested_idx" ON "guardian_consents" USING btree (lower("guardian_email"),"requested_at");--> statement-breakpoint
ALTER POLICY "guardian_consents_auth_insert" ON "guardian_consents" TO studia_auth WITH CHECK ("guardian_consents"."granted_at" is null and "guardian_consents"."revoked_at" is null and "guardian_consents"."evidence_hash" is null
        and "guardian_consents"."token_hash" is not null
        and "guardian_consents"."requested_at" = now()
        and "guardian_consents"."expires_at" > now() and "guardian_consents"."expires_at" <= now() + interval '7 days'
        and exists (select 1 from users u where u.id = "guardian_consents"."user_id"
                    and lower(u.email) <> lower("guardian_consents"."guardian_email")));--> statement-breakpoint
ALTER POLICY "documents_owner_insert" ON "documents" TO studia_app WITH CHECK ("documents"."owner_id" = nullif(current_setting('app.user_id', true), '')::uuid
        and "documents"."storage_key" is null and "documents"."status" = 'uploaded' and "documents"."error" is null
        and "documents"."retention_until" is null and "documents"."deleted_at" is null
        and (select studia_current_user_has_full_access()));--> statement-breakpoint
-- Revues STU-012 : search_path des fonctions avec pg_temp en dernier, appels qualifiés.
ALTER FUNCTION studia_age_band(integer, integer, timestamptz) SET search_path = pg_catalog, pg_temp;--> statement-breakpoint
ALTER FUNCTION studia_current_user_has_full_access() SET search_path = pg_catalog, pg_temp;--> statement-breakpoint

-- Hypothèse des deux triggers : le module identity se connecte directement avec le rôle LOGIN
-- studia_auth (ADR-0004), donc current_user = 'studia_auth' pendant ses écritures. Les autres
-- rôles sont tenus par les GRANT (studia_app ne peut écrire ni l'âge ni les consentements) ;
-- le propriétaire garde la main pour le support. Ne pas appeler ces UPDATE depuis une fonction
-- SECURITY DEFINER (current_user y serait le propriétaire).
CREATE OR REPLACE FUNCTION users_age_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user <> 'studia_auth' THEN
    RETURN NEW;
  END IF;
  IF (NEW.birth_year, NEW.birth_month, NEW.age_band)
     IS NOT DISTINCT FROM (OLD.birth_year, OLD.birth_month, OLD.age_band) THEN
    RETURN NEW;
  END IF;
  IF OLD.age_band IS NOT NULL OR OLD.birth_year IS NOT NULL OR OLD.birth_month IS NOT NULL THEN
    RAISE EXCEPTION 'âge déjà déclaré' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.birth_year IS NULL OR NEW.birth_month IS NULL
     OR make_date(NEW.birth_year, NEW.birth_month, 1) > (now() AT TIME ZONE 'UTC')::date
     OR NEW.age_band IS DISTINCT FROM public.studia_age_band(NEW.birth_year, NEW.birth_month, now()) THEN
    RAISE EXCEPTION 'tranche d''âge incohérente avec la date de naissance'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- Consentement : preuve, jeton et expiration gelés une fois donné ; une demande en attente ne
-- peut qu'être raccourcie ou invalidée (pas de jeton ressuscité) ; retrait définitif.
CREATE OR REPLACE FUNCTION guardian_consents_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user <> 'studia_auth' THEN
    RETURN NEW;
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'consentement retiré : modification interdite' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.granted_at IS NOT NULL THEN
    IF (NEW.granted_at, NEW.evidence_hash, NEW.token_hash, NEW.expires_at)
       IS DISTINCT FROM (OLD.granted_at, OLD.evidence_hash, OLD.token_hash, OLD.expires_at) THEN
      RAISE EXCEPTION 'consentement déjà donné : preuve non modifiable' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at
     AND (NEW.expires_at IS NULL OR OLD.expires_at IS NULL OR NEW.expires_at > OLD.expires_at) THEN
    RAISE EXCEPTION 'une demande ne peut pas être prolongée' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.token_hash IS NOT NULL AND NEW.token_hash IS DISTINCT FROM OLD.token_hash THEN
    RAISE EXCEPTION 'jeton non modifiable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.granted_at IS NOT NULL
     AND (OLD.expires_at IS NULL OR OLD.expires_at < now() OR OLD.token_hash IS NULL
          OR NEW.evidence_hash IS NULL) THEN
    RAISE EXCEPTION 'demande expirée, remplacée ou preuve absente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
