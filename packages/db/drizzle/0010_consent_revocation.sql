ALTER TABLE "guardian_consents" ADD COLUMN "revoke_token_hash" text;--> statement-breakpoint
ALTER TABLE "guardian_consents" ADD CONSTRAINT "guardian_consents_revokeTokenHash_unique" UNIQUE("revoke_token_hash");--> statement-breakpoint

-- Retrait du consentement par le tuteur (STU-062, RGPD art. 7.3) : le jeton de retrait est posé
-- à la confirmation, puis seul revoked_at peut encore changer, une fois.
GRANT UPDATE (revoke_token_hash) ON guardian_consents TO studia_auth;--> statement-breakpoint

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
    -- Preuve, jetons et expiration gelés une fois le consentement donné.
    IF (NEW.granted_at, NEW.evidence_hash, NEW.token_hash, NEW.expires_at, NEW.revoke_token_hash)
       IS DISTINCT FROM
       (OLD.granted_at, OLD.evidence_hash, OLD.token_hash, OLD.expires_at, OLD.revoke_token_hash) THEN
      RAISE EXCEPTION 'consentement déjà donné : preuve non modifiable' USING ERRCODE = 'restrict_violation';
    END IF;
    -- Retrait : horodaté par la base, pas par l'appelant.
    IF NEW.revoked_at IS NOT NULL THEN
      NEW.revoked_at := now();
    END IF;
    RETURN NEW;
  END IF;
  -- Demande en attente : on ne retire que ce qui a été donné ; on la remplace ou on l'expire.
  IF NEW.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'seul un consentement donné peut être retiré' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at
     AND (NEW.expires_at IS NULL OR OLD.expires_at IS NULL OR NEW.expires_at > OLD.expires_at) THEN
    RAISE EXCEPTION 'une demande ne peut pas être prolongée' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.token_hash IS NOT NULL AND NEW.token_hash IS DISTINCT FROM OLD.token_hash THEN
    RAISE EXCEPTION 'jeton non modifiable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.granted_at IS NULL AND NEW.revoke_token_hash IS NOT NULL THEN
    RAISE EXCEPTION 'jeton de retrait réservé à un consentement donné' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.granted_at IS NOT NULL
     AND (OLD.expires_at IS NULL OR OLD.expires_at < now() OR OLD.token_hash IS NULL
          OR NEW.evidence_hash IS NULL OR NEW.revoke_token_hash IS NULL) THEN
    RAISE EXCEPTION 'demande expirée, remplacée, preuve ou jeton de retrait absent'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- Passage à 15 ans (STU-062) : l'accès se calcule sur l'âge du jour, pas sur la tranche
-- enregistrée à la déclaration. Un élève qui a 15 ans n'a plus besoin du consentement, sans
-- tâche planifiée ni modification de la déclaration (age_band reste la tranche déclarée).
-- Compte sans date de naissance (créé par le support) : la tranche enregistrée fait foi.
CREATE OR REPLACE FUNCTION studia_current_user_has_full_access()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = nullif(current_setting('app.user_id', true), '')::uuid
      AND u.deleted_at IS NULL
      AND u.age_band IS NOT NULL
      AND (
        coalesce(public.studia_age_band(u.birth_year, u.birth_month, now()), u.age_band) <> 'u15'
        OR EXISTS (
          SELECT 1 FROM public.guardian_consents g
          WHERE g.user_id = u.id AND g.granted_at IS NOT NULL AND g.revoked_at IS NULL
        )
      )
  )
$$;
