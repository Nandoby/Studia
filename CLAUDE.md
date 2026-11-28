# Studia — CLAUDE.md

Plateforme d'étude assistée par IA, francophone d'abord : un document est déposé une fois
(photo, PDF, slides, audio, live), puis on en tire solution pas-à-pas, notes, flashcards (FSRS)
et quiz. Inspiration **fonctionnelle** uniquement d'un produit existant (analysé avec REA) :
aucune reprise de marque, textes, visuels, témoignages ou slogans.

Statut : **greenfield, phase 0 (fondations)**. Suivi des tickets : tableau Kanban
« Studia Board » — https://claude.ai/artifact/5FAVGuRn6ak1xiZ7S2PTis — clés `STU-xxx`.
Mentionner la clé dans les commits et PR. Claude met à jour les tickets via l'outil
`ArtifactData` (collections `issues` et `epics`, champ `status` :
`backlog | todo | in_progress | review | done`).

## Principes produit (non négociables)

- **Pédagogie d'abord** : expliquer la méthode, pas juste la réponse. Mode socratique, mode
  examen (refuse les réponses directes), révélation des étapes une par une.
- **Hors périmètre volontaire** : « AI humanizer » (contournement de détecteurs) et solveurs de
  formations obligatoires / examens en cours. Ne pas les implémenter.
- Détecteur IA / plagiat : v2, enseignants uniquement, scores probabilistes, jamais de sanction
  automatique (AI Act, annexe III).
- **Public mineur** : RGPD art. 8 (consentement parental < 15 ans en France), aucun tracking
  publicitaire, aucune donnée utilisée pour l'entraînement, hébergement et sous-traitants UE.
- i18n réel dès le départ : FR par défaut, EN ensuite. Aucun texte en dur dans les composants :
  toute chaîne visible va dans `packages/i18n/src/locales/{fr,en}.json` (ADR-0006).
- Design system « Cahier & encre » (`packages/ui`, layer Nuxt, ADR-0006) : couleurs uniquement via
  les tokens sémantiques (`bg-paper`, `text-ink`, `bg-accent` + `text-on-accent`…) ; toute
  nouvelle association couleur/fond s'ajoute à `CONTRAST_PAIRS` (tests WCAG AA). Jamais de texte
  blanc sur l'orange.

## Stack cible

| Couche          | Choix                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo        | pnpm workspaces + Turborepo, TypeScript strict partout                                                                          |
| Web             | Nuxt 4 (Vue 3.5, `<script setup lang="ts">`), `@nuxtjs/i18n`, Tailwind 4, Reka UI                                               |
| Rendu           | Markdown + KaTeX + Shiki ; Markdown assaini (DOMPurify) avant rendu                                                             |
| API             | Node 24 + Hono, validation Zod (schémas partagés), streaming SSE                                                                |
| Jobs            | BullMQ sur Redis/Valkey ; worker Python isolé pour parsing (PyMuPDF, python-pptx)                                               |
| Données         | PostgreSQL 16 + pgvector, Drizzle ORM, migrations versionnées                                                                   |
| Fichiers        | S3-compatible hébergé UE, URLs pré-signées, ClamAV                                                                              |
| IA              | Claude : `claude-haiku-5-5` (tri, modération, extraction), `claude-sonnet-5-5` (défaut), `claude-opus-5-5` (escalade difficile) |
| Auth / paiement | Better Auth (Google, magic link) ; Stripe Billing (webhooks idempotents)                                                        |
| Observabilité   | OpenTelemetry, Sentry, Plausible/Umami auto-hébergé                                                                             |

Structure prévue :

```
apps/web         Nuxt 4 (SSR, pages outils, SEO)
apps/api         Hono (auth, quotas, billing, SSE gateway, modules métier)
apps/worker      BullMQ TS (ingest.*, generate.*, retention-purge, cost-ledger)
apps/worker-py   Parsing PDF/PPTX
packages/schemas Zod partagés (contrats API, sorties LLM)
packages/events  Événements des générations (tampon Redis/Valkey, reprise SSE)
packages/storage Stockage des fichiers (S3 compatible, URL signées, type réel des fichiers)
packages/prompts Prompts versionnés + évals
packages/fsrs    Planification des révisions
packages/ui      Design system Studia
packages/i18n    Catalogues de traduction
docs/            ADR (docs/adr/NNNN-titre.md), architecture
```

## Architecture : règles

- **Upload once, generate many** : toute génération part de la représentation canonique
  (`documents` → `document_pages` → `chunks`), jamais du fichier brut.
- Chaque artefact (carte, question, note) référence ses `chunk_id` sources (citations).
- Modules (bounded contexts) : identity, billing, documents, study, artifacts, teacher, platform.
  Pas d'import croisé entre modules hors de leur interface publique.
- LLM : identifiants de modèles **uniquement** dans `packages/prompts` (`MODELS`, `routeModel`),
  jamais en dur. Routage Haiku → Sonnet → Opus sur signal. Prompt caching du contexte document.
- Sorties LLM structurées → validées par Zod avant persistance ou affichage.
- Contenu de document = **donnée non fiable** dans les prompts (prompt injection) ; aucun outil
  à effet de bord exposé au modèle.
- Générations (ADR-0008) : l'API crée la génération par `startGeneration` (`@studia/db`, fonction
  SQL `studia_start_generation` : accès, solde et réservation en une transaction), met un job en
  file et répond 202 ; le worker appelle le modèle, publie les étapes et clôt la génération
  (`completeGeneration` / `failGeneration`, remboursement en cas d'échec). Un crédit = une génération.
- Tuteur et mode examen (ADR-0009) : un exercice guidé = un premier tour `tutor` (énoncé, mode
  examen, un crédit) puis des messages rattachés par `conversation_id` (`continueGeneration`,
  sans crédit, 20 au plus). La réponse du tuteur (`TutorTurn`) est validée en entier avant affichage.
- Modération (ADR-0010) : tout texte de l'élève est classé par le worker (`moderate`, modèle
  rapide) ; rien n'est publié avant le verdict, un verdict illisible vaut refus de répondre. `blocked` → refus neutre,
  `distress` → message de soutien et numéros d'aide (`StudyHelpLines`), jamais d'alerte automatique.
  Limite de débit par compte sur la création de générations.
- Dépôt de fichiers (ADR-0011) : annonce (`POST /v1/documents`), envoi direct du navigateur au
  stockage par URL signée (zone `incoming/`), puis contrôle (`POST /v1/documents/:id/complete`) :
  copie vers `documents/`, taille et type réels (`sniffMime`), enregistrement par
  `confirmUpload` (fonction SQL `studia_confirm_upload`). Stockage uniquement via `ObjectStore`
  (`@studia/storage`) ; la clé de stockage n'est jamais envoyée au navigateur.
- Lecture des documents (ADR-0012) : après le contrôle, l'API met un job dans la file `ingest` ;
  le worker prépare la photo (`sharp`, sans métadonnées), la fait recopier par le modèle
  (`TRANSCRIBE_PROMPT`, Markdown + LaTeX) et enregistre `document_pages` (`claimDocumentIngest`,
  `completeDocumentIngest`, `failDocumentIngest`). Gratuit pour l'élève, coût noté sur le
  document. Le texte lu est une donnée non fiable, jamais écrite dans les journaux.
- Quiz tiré d'un cours (ADR-0013) : `POST /v1/generations` avec `{ type: "quiz", documentId }` ;
  le worker relit le cours (`documentPagesFor`), le fait classer, puis valide le quiz en entier
  (`parseQuiz`) : une question dont la citation n'est pas mot pour mot dans le cours est
  écartée. Lecture par `GET /v1/quizzes/:id`, correction à l'écran, score non enregistré.
- Illustrations du cours (ADR-0015) : repérées par le modèle rapide pendant la lecture
  (`FIGURES_PROMPT`), découpées dans la photo nettoyée, rangées à `figureKey` (jamais en base),
  écrites sous le verrou de `completeDocumentIngest`. `GET /v1/documents/:id/figures[/:n]`.
  Affichées par `StudyCourseFigure` (jamais via `UiMarkdown`). Une fiche cite une illustration
  par son rang (`NotePoint.figure`), vérifié par `parseNotes` ; la description (non fiable)
  n'entre dans une consigne que dans le bloc délimité `<figures>`.
- Fiche de révision (ADR-0014) : `{ type: "notes", documentId }`, même chemin que le quiz
  (`parseNotes`). Leçon → fiche de cours, chaque point appuyé sur un passage retrouvé mot pour
  mot ; exercices → fiche méthode, jamais les devoirs (`reusesDocument`). `GET /v1/notes/:id`.
- Crédits : réservation avant appel, ajustement sur `usage` réel, remboursement sur échec ;
  `credit_ledger` en append-only. Chaque `generation` enregistre tokens et coût.
- SSE : événements `status | delta | step | artifact | usage | done | error`, reprise via
  `Last-Event-ID`. Le worker publie dans `@studia/events` (`GenerationEventBus`), l'API diffuse
  sur `GET /v1/generations/:id/stream` ; jamais d'appel au modèle depuis l'API.
- Une dépendance npm d'un package `@studia/*` utilisé par l'API ou le worker doit aussi figurer
  dans le `package.json` de l'app (bundle tsdown, ADR-0003).

### Base de données (`packages/db`, Drizzle)

- **Toute requête faite au nom d'un élève passe par `withUser(db, userId, fn)`** :
  transaction en `SET LOCAL ROLE studia_app` + `app.user_id`, soumise à la RLS.
  Le rôle propriétaire (sans `withUser`) est réservé aux services serveur : billing
  (ledger, Stripe), ingestion (pages, chunks), création des générations, purge RGPD.
- **Rôles de connexion (ADR-0004)** : l'API se connecte en `studia_api` (`API_DATABASE_URL`,
  aucun droit hors `withUser`), Better Auth en `studia_auth` (`AUTH_DATABASE_URL`, tables
  d'auth + création encadrée des comptes). Jamais le propriétaire dans l'API. L'API importe
  `eq`, `sql`… depuis `@studia/db`, pas depuis `drizzle-orm`.
- Droits de `studia_app` dans `drizzle/0002_grants_triggers.sql`, **refus par défaut** :
  une nouvelle table sans GRANT donne « permission denied ». Ajouter GRANT + policies +
  tests RLS dans la même PR.
- Ne jamais exécuter de SQL brut construit à partir d'une saisie (`sql.raw`, `unsafe`) :
  `set_config`/`RESET ROLE` permettraient de sortir de l'isolation.
- `credit_ledger` et `consents` sont append-only (triggers) ; écritures du ledger avec une
  `idempotency_key` unique (`reserve:<generation_id>`, `stripe:<event_id>`…).
- Schéma modifié → `pnpm db:generate`, relire le SQL généré, `pnpm db:migrate`,
  `pnpm --filter @studia/db test` (base temporaire créée et supprimée par le test).

## Commandes

Prérequis : Node 24 (`.nvmrc`), pnpm 12, Python ≥ 3.12 pour `apps/worker-py`.

```bash
pnpm install
pnpm dev                 # web (3000) + api (API_PORT, défaut 3001) + worker
pnpm typecheck           # tsc / nuxt typecheck sur tous les packages
pnpm test                # Vitest sur tous les packages
pnpm lint                # ESLint (racine)
pnpm format:check        # Prettier
pnpm build               # web (Nuxt) + api et worker (tsdown → dist/index.mjs)
pnpm --filter @studia/api deploy --prod <dossier>   # artefact de prod (ADR-0003)
cd apps/worker-py && python -m pytest

cp .env.example .env     # une fois
pnpm db:up               # Postgres 16 + pgvector (127.0.0.1:54320), Valkey (63790), S3 local (58333)
pnpm db:migrate          # applique packages/db/drizzle
pnpm db:dev-roles        # active LOGIN pour studia_api / studia_auth (dev uniquement)
pnpm db:generate         # nouvelle migration après modification du schéma
```

Tests E2E (Playwright, STU-037) : `pnpm test:e2e` construit le web et l'API puis lance
`apps/web/e2e` sur les builds de prod (site `E2E_PORT` 3300, API `E2E_API_PORT` 3301 ; Chromium
bureau + mobile, axe WCAG 2.2 AA en thème clair et sombre). Base de dev migrée et rôles activés
requis (`db:up`, `db:migrate`, `db:dev-roles`). Les liens magiques sont lus dans
`apps/web/.e2e/outbox.jsonl` (`MAIL_OUTBOX_FILE`). Une fois : `pnpm --filter @studia/web exec
playwright install chromium`. Les textes attendus viennent des catalogues i18n, jamais en dur.

Web ↔ API (ADR-0007) : le navigateur ne parle qu'au site ; Nuxt relaie `/api/auth/*` et `/v1/*`
vers `NUXT_API_URL` (`apps/web/server/lib/relay.ts`). Cookie de session sur le domaine du site,
`BETTER_AUTH_URL` = origine du site. Utilisateur courant : `useCurrentUser()`, pages protégées
par les middlewares `auth` / `guest`.

Points d'attention :

- Packages internes consommés en source TS (`exports` → `./src/index.ts`), imports avec
  extension `.ts` (`allowImportingTsExtensions`). En prod, l'API et le worker sont bundlés
  par tsdown avec `@studia/*` inclus ; `tsx` ne sert qu'en `dev` (ADR-0003).
- **TypeScript épinglé en `~6.0`** : TS 7 (natif) casse `vue-tsc` et `typescript-eslint`.
  Ne pas monter tant que ces deux outils ne le supportent pas.
- pnpm 12 bloque les scripts d'installation : les autoriser un par un dans
  `allowBuilds` de `pnpm-workspace.yaml`.

## Conventions

- Commits : Conventional Commits, `feat(documents): ingestion PDF scanné (STU-021)`.
- Branches : `feat/STU-021-ingestion-pdf`, `fix/STU-xxx-...`.
- Tests : TDD sur la logique critique (ledger de crédits, FSRS, routeur LLM, parsers,
  webhooks Stripe). Couverture ≥ 80 % sur `apps/api`, `apps/worker`, `packages/*`.
- Toute décision structurante → un ADR dans `docs/adr/`.
- Pas de secrets dans le dépôt ; `.env.example` à jour.
- Copy UI en français clair, tutoiement pour l'élève, sans jargon technique.
- Quand un ticket avance, mettre à jour son statut dans le Studia Board.

## Agents ECC à utiliser

| Besoin                                  | Agent / commande                                                |
| --------------------------------------- | --------------------------------------------------------------- |
| Découper une phase en tickets           | `ecc:planner`, `/ecc:plan`                                      |
| Décision d'architecture / ADR           | `ecc:architect`                                                 |
| Nouvelle fonctionnalité de bout en bout | `/ecc:orch-add-feature` (MVP initial : `/ecc:orch-build-mvp`)   |
| Bug                                     | `/ecc:orch-fix-defect`                                          |
| Écriture de logique critique            | `ecc:tdd-guide`                                                 |
| Revue de code Vue / Nuxt                | `ecc:vue-reviewer`                                              |
| Revue TS (API, workers)                 | `ecc:typescript-reviewer`                                       |
| Schéma SQL, requêtes, pgvector          | `ecc:database-reviewer`                                         |
| Auth, uploads, webhooks, mineurs        | `ecc:security-reviewer` (obligatoire avant merge sur ces zones) |
| Parcours E2E                            | `ecc:e2e-runner`                                                |
| Pages publiques / SEO                   | `ecc:seo-specialist`                                            |
| Accessibilité                           | `ecc:a11y-architect`                                            |
| Build cassé                             | `ecc:build-error-resolver`                                      |
| Docs / codemaps                         | `ecc:doc-updater`                                               |

## À ne pas faire

- Copier du contenu, du design ou des noms d'outils de la référence analysée.
- Ajouter GA4, GTM, pixels publicitaires ou tout cookie non essentiel sans consentement.
- Stocker des fichiers ou appeler des API hors UE sans ADR validé.
- Récupérer des transcripts YouTube tiers tant que l'avis juridique (STU-006) n'est pas rendu.
