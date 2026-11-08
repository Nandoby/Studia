-- Droits du rôle studia_auth (module identity / Better Auth). Refus par défaut, comme 0002.
-- studia_app ne reçoit aucun droit sur les tables d'authentification.
GRANT USAGE ON SCHEMA public TO studia_auth;--> statement-breakpoint

-- users : lecture (comptes non supprimés, policy) et création encadrée (policy WITH CHECK :
-- rôle « student », sans tranche d'âge). Modification limitée aux champs d'identité
-- fournis par le fournisseur ; email, rôle, âge et suppression restent hors de portée.
GRANT SELECT, INSERT ON users TO studia_auth;--> statement-breakpoint
GRANT UPDATE (display_name, image, email_verified, updated_at) ON users TO studia_auth;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, accounts, verifications, rate_limits
  TO studia_auth;
