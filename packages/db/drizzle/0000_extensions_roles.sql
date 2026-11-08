-- Extensions et rôle applicatif soumis à la RLS.
-- Un rôle est global au cluster : création idempotente. Exige CREATEROLE (ou superuser).
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studia_app') THEN
    CREATE ROLE studia_app NOLOGIN;
  END IF;
END
$$;--> statement-breakpoint
-- PG16 : le créateur d'un rôle n'a que ADMIN OPTION. Il doit pouvoir faire
-- SET LOCAL ROLE studia_app (withUser) sans hériter de ses droits.
GRANT studia_app TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
