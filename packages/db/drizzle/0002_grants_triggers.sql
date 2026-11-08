-- Droits du rôle applicatif studia_app. Refus par défaut : toute nouvelle table
-- doit recevoir ses GRANT ici (sinon « permission denied »). La RLS filtre ensuite les lignes.
GRANT USAGE ON SCHEMA public TO studia_app;--> statement-breakpoint

-- Lecture de ses propres données (filtrées par la RLS).
GRANT SELECT ON
  users, guardian_consents, consents, plans, subscriptions, credit_ledger,
  documents, document_pages, chunks, generations
  TO studia_app;--> statement-breakpoint

-- users : l'élève ne modifie que son nom affiché et sa langue.
-- Rôle, tranche d'âge, email, création et suppression : service identity (rôle privilégié).
GRANT UPDATE (display_name, locale) ON users TO studia_app;--> statement-breakpoint

-- consents : journal de preuve, ajout uniquement.
GRANT INSERT ON consents TO studia_app;--> statement-breakpoint

-- documents : création (champs techniques bloqués par la policy d'insertion),
-- renommage et suppression. Le reste est réservé au serveur.
GRANT INSERT ON documents TO studia_app;--> statement-breakpoint
GRANT UPDATE (title, subject, language) ON documents TO studia_app;--> statement-breakpoint
GRANT DELETE ON documents TO studia_app;--> statement-breakpoint

-- Fonctions de garde. search_path figé pour éviter tout détournement.
CREATE OR REPLACE FUNCTION studia_forbid_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION '% est append-only : UPDATE interdit', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION studia_forbid_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION '% : TRUNCATE interdit', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;--> statement-breakpoint

-- credit_ledger : append-only. Seule exception, le SET NULL de generation_id
-- déclenché par la suppression d'une génération (ON DELETE SET NULL).
CREATE OR REPLACE FUNCTION credit_ledger_guard_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.generation_id IS NULL
     AND (NEW.id, NEW.user_id, NEW.delta, NEW.reason, NEW.idempotency_key, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.user_id, OLD.delta, OLD.reason, OLD.idempotency_key, OLD.created_at)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'credit_ledger est append-only : UPDATE interdit'
    USING ERRCODE = 'restrict_violation';
END
$$;--> statement-breakpoint
CREATE TRIGGER credit_ledger_no_update
  BEFORE UPDATE ON credit_ledger
  FOR EACH ROW EXECUTE FUNCTION credit_ledger_guard_update();--> statement-breakpoint
CREATE TRIGGER credit_ledger_no_truncate
  BEFORE TRUNCATE ON credit_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION studia_forbid_truncate();--> statement-breakpoint

-- consents : append-only (preuve de consentement). DELETE uniquement par cascade RGPD.
CREATE TRIGGER consents_no_update
  BEFORE UPDATE ON consents
  FOR EACH ROW EXECUTE FUNCTION studia_forbid_update();--> statement-breakpoint
CREATE TRIGGER consents_no_truncate
  BEFORE TRUNCATE ON consents
  FOR EACH STATEMENT EXECUTE FUNCTION studia_forbid_truncate();
