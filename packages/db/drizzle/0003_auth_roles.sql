-- Rôles de connexion séparés (STU-053, ADR-0004). Créés NOLOGIN : le mot de passe et LOGIN
-- sont donnés par l'exploitation (prod) ou par `pnpm db:dev-roles` (poste de dev, CI, tests).
-- Un rôle est global au cluster : création idempotente. Exige CREATEROLE (ou superuser).
--
-- studia_api  : connexion de l'API. Aucun droit propre ; membre de studia_app en INHERIT FALSE,
--               donc toute requête hors withUser() (SET LOCAL ROLE studia_app) est refusée,
--               et un RESET ROLE injecté ne rend aucun privilège.
-- studia_auth : connexion du module identity (Better Auth). Droits limités aux tables
--               d'authentification et à la création encadrée des comptes (migration 0005).
-- Le EXCEPTION couvre deux migrations concurrentes sur le même cluster (bases de test parallèles).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studia_api') THEN
    BEGIN
      CREATE ROLE studia_api NOLOGIN NOINHERIT;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studia_auth') THEN
    BEGIN
      CREATE ROLE studia_auth NOLOGIN;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END;
  END IF;
END
$$;--> statement-breakpoint
GRANT studia_app TO studia_api WITH INHERIT FALSE, SET TRUE;
