-- Déclaration d'âge et consentement parental par le module identity (studia_auth, ADR-0005).

-- users : la déclaration d'âge s'ajoute aux colonnes de 0005.
GRANT EXECUTE ON FUNCTION studia_age_band(integer, integer, timestamptz) TO studia_auth;--> statement-breakpoint
GRANT UPDATE (birth_year, birth_month, age_band) ON users TO studia_auth;--> statement-breakpoint

-- guardian_consents : création (policy : en attente, tuteur ≠ élève) et suivi du double opt-in.
GRANT SELECT, INSERT ON guardian_consents TO studia_auth;--> statement-breakpoint
GRANT UPDATE (token_hash, expires_at, granted_at, revoked_at, evidence_hash)
  ON guardian_consents TO studia_auth;--> statement-breakpoint

-- Âge déclaré une seule fois, et cohérent avec la date de naissance : même avec le rôle
-- studia_auth, impossible de se déclarer majeur avec une naissance en 2014, ni de changer
-- d'âge après coup (correction : support, rôle propriétaire).
CREATE OR REPLACE FUNCTION users_age_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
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
     OR NEW.age_band IS DISTINCT FROM studia_age_band(NEW.birth_year, NEW.birth_month, now()) THEN
    RAISE EXCEPTION 'tranche d''âge incohérente avec la date de naissance'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER users_age_guard
  BEFORE UPDATE OF birth_year, birth_month, age_band ON users
  FOR EACH ROW EXECUTE FUNCTION users_age_guard();--> statement-breakpoint

-- Consentement : une preuve donnée ne se réécrit pas, un retrait est définitif, et l'on ne
-- consent pas à une demande expirée.
CREATE OR REPLACE FUNCTION guardian_consents_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user <> 'studia_auth' THEN
    RETURN NEW;
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'consentement retiré : modification interdite' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.granted_at IS NOT NULL
     AND (NEW.granted_at, NEW.evidence_hash) IS DISTINCT FROM (OLD.granted_at, OLD.evidence_hash) THEN
    RAISE EXCEPTION 'consentement déjà donné : preuve non modifiable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.granted_at IS NULL AND NEW.granted_at IS NOT NULL
     AND (OLD.expires_at IS NULL OR OLD.expires_at < now() OR NEW.evidence_hash IS NULL) THEN
    RAISE EXCEPTION 'demande expirée ou preuve absente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER guardian_consents_guard
  BEFORE UPDATE ON guardian_consents
  FOR EACH ROW EXECUTE FUNCTION guardian_consents_guard();
