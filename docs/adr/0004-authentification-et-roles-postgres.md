# ADR-0004 — Authentification (Better Auth) et rôles Postgres de connexion

- **Statut** : Accepté
- **Date** : 2026-11-08
- **Tickets** : STU-011, STU-052, STU-053
- **Complète** : ADR-0001 (choix de Better Auth)

## Contexte

L'ADR-0001 retient Better Auth (Google, lien magique). Il faut décider où vivent ses données,
avec quels droits Postgres l'API se connecte, et comment protéger les routes d'auth d'un public
en partie mineur.

Jusqu'ici l'API était prévue pour se connecter avec le rôle **propriétaire** du schéma et basculer
via `SET LOCAL ROLE studia_app` (`withUser`). La revue de STU-009 a relevé qu'une injection SQL
pourrait alors faire `RESET ROLE` et retrouver tous les droits, RLS comprise.

## Décision

### Rôles de connexion (STU-053)

- **Propriétaire** (`DATABASE_URL`) : migrations, worker, services serveur (ledger, ingestion,
  purge RGPD).
- **`studia_api`** (`API_DATABASE_URL`) : aucun droit propre. Membre de `studia_app` en
  `INHERIT FALSE, SET TRUE` : tout passe par `withUser()`. Un `RESET ROLE` injecté ne rend
  aucun privilège.
- **`studia_auth`** (`AUTH_DATABASE_URL`) : tables `sessions`, `accounts`, `verifications`,
  `rate_limits`. Sur `users` : lecture des comptes non supprimés, création **seulement** en
  `role = 'student'` sans tranche d'âge (policy `WITH CHECK`), mise à jour limitée à
  `display_name`, `image`, `email_verified`, `updated_at`. Aucun accès aux données d'étude ni
  au ledger.

Les rôles sont créés `NOLOGIN` par la migration `0003` ; le mot de passe et `LOGIN` sont donnés par
l'exploitation en production, par `pnpm db:dev-roles` en local, et par `createTestDatabase()` dans
les tests. Aucun secret dans les migrations.

### Better Auth dans l'API (module identity)

- Monté sur `/api/auth/*` dans `apps/api`, connecté avec `studia_auth`.
- Table « user » = notre table `users` (`name` → `display_name`), identifiants UUID.
  Un compte créé par l'auth a `age_band` NULL : `GET /v1/me` renvoie `onboardingRequired: true`
  jusqu'à la déclaration d'âge et, le cas échéant, au consentement parental (STU-012).
- Un compte supprimé logiquement est invisible pour `studia_auth` : ses sessions ne sont plus
  valides et une réinscription avec le même email crée un nouveau compte.
- Cookies préfixés `studia.`, `HttpOnly`, `SameSite=Lax`, `Secure` en production ; sessions de
  7 jours prolongées quotidiennement.
- CSRF et redirections : `trustedOrigins = [WEB_ORIGIN]`. Les contrôles d'origine sont forcés
  explicitement (Better Auth les désactive sinon quand il détecte un environnement de test).
- Lien magique : 10 minutes, usage unique, jeton stocké haché ; 5 demandes / 10 min / IP.
- Limitation de débit stockée en base (`rate_limits`), partagée entre instances.
- IP client : sans proxy déclaré, l'API pose elle-même l'IP de la socket dans un en-tête interne
  (toute valeur fournie par le client est écrasée). Derrière un proxy, `TRUSTED_PROXIES` (IP/CIDR
  validés) active `X-Forwarded-For`, cru **uniquement** si la socket appartient à ces proxys.
- `NODE_ENV` est obligatoire : un oubli ne bascule pas en mode développement.
- Google OAuth activé seulement si `GOOGLE_CLIENT_ID`/`SECRET` sont fournis ; jetons OAuth chiffrés
  en base ; liaison automatique au compte existant si Google confirme l'email.
- Télémétrie Better Auth désactivée.

### Envoi d'emails

Aucun fournisseur d'email UE n'est encore choisi (lié à l'ADR-0002 / STU-007). En développement,
le lien est affiché dans la console ; **en production, l'API refuse de démarrer** sans fournisseur
plutôt que de journaliser des liens de connexion.

### API HTTP (STU-052)

CORS limité à `WEB_ORIGIN` avec cookies ; `hono/csrf` sur `/v1/*` ; corps limité à 16 Kio
sur `/api/auth/*` ; journaux d'erreur sans requête SQL ni paramètres ; en-têtes de sécurité (`nosniff`, `X-Frame-Options: DENY`,
CSP `default-src 'none'`, HSTS) ; arrêt propre sur `SIGTERM`/`SIGINT` (fin des requêtes en cours,
fermeture des pools, sortie forcée après 10 s) ; version lue depuis `package.json` ; erreurs JSON
`{ "error": "<code>" }` sans détail interne.

## Conséquences

- Deux pools Postgres dans l'API (`studia_api`, `studia_auth`) au lieu d'un.
- Toute nouvelle table d'auth doit recevoir ses GRANT pour `studia_auth` (refus par défaut).
- L'API importe les opérateurs Drizzle via `@studia/db` : Better Auth tire une variante de
  `drizzle-orm` (pair `kysely`) dont les types ne sont pas compatibles avec ceux de `@studia/db`.
- Mise en production bloquée tant qu'un fournisseur d'email UE n'est pas branché.
- À faire : règle ESLint interdisant `sql.raw` / `.unsafe()` / l'import direct de `postgres` hors
  `packages/db` (bloquée par le hook de protection de la config ESLint, à appliquer à la main).
