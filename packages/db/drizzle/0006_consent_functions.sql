-- Consentement parental (STU-012, ADR-0005). Fonctions utilisées par les policies (0007)
-- et les triggers (0008) ; créées avant eux.

-- Tranche d'âge au plus jeune possible (jour de naissance non collecté : l'anniversaire compte
-- à partir du mois suivant), en UTC. Doit rester identique à ageBandFor() (apps/api, age.ts).
CREATE OR REPLACE FUNCTION studia_age_band(birth_year integer, birth_month integer, at timestamptz)
RETURNS age_band
LANGUAGE sql IMMUTABLE STRICT
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN age < 15 THEN 'u15'::public.age_band
    WHEN age < 18 THEN '15_17'::public.age_band
    ELSE 'adult'::public.age_band
  END
  FROM (
    SELECT extract(year FROM at AT TIME ZONE 'UTC')::integer - birth_year
         - CASE WHEN extract(month FROM at AT TIME ZONE 'UTC')::integer <= birth_month THEN 1 ELSE 0 END
         AS age
  ) a
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION studia_age_band(integer, integer, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- L'utilisateur courant (app.user_id) a-t-il accès complet ? Faux tant que l'âge n'est pas
-- déclaré, et pour un moins de 15 ans sans consentement parental actif (mode restreint).
-- SECURITY DEFINER pour lire guardian_consents sans dépendre des policies de l'appelant ;
-- sans paramètre, elle ne renseigne que sur soi-même.
CREATE OR REPLACE FUNCTION studia_current_user_has_full_access()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = nullif(current_setting('app.user_id', true), '')::uuid
      AND u.deleted_at IS NULL
      AND u.age_band IS NOT NULL
      AND (
        u.age_band <> 'u15'
        OR EXISTS (
          SELECT 1 FROM public.guardian_consents g
          WHERE g.user_id = u.id AND g.granted_at IS NOT NULL AND g.revoked_at IS NULL
        )
      )
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION studia_current_user_has_full_access() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studia_current_user_has_full_access() TO studia_app;
