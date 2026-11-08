# ADR-0001 — Choix de la stack technique

- **Statut** : Accepté
- **Date** : 2026-11-08
- **Ticket** : STU-004
- **Auteurs** : équipe Studia (proposition `ecc:architect`)

## Contexte

Studia est une plateforme d'étude assistée par IA destinée en priorité à un public francophone,
dont une part importante de mineurs. Besoins structurants :

- ~30 pages publiques indexables (pages outils, matières) → **SSR et SEO** indispensables.
- Traitements longs (OCR/vision, parsing PDF, transcription, génération) → **files de jobs**
  avec retries et priorités par plan.
- Réponses IA longues → **streaming** vers le navigateur.
- Recherche sémantique sur les documents de l'élève → **embeddings**.
- RGPD (art. 8, mineurs), hébergement **UE**, pas de tracking publicitaire.
- Petite équipe : un seul langage principal, types partagés de bout en bout.

L'analyse REA de la référence fonctionnelle montre une stack Nuxt 3 + API séparée ; elle sert
d'indice, pas de modèle.

## Options étudiées

| Sujet    | Options                                                 | Retenu                                         |
| -------- | ------------------------------------------------------- | ---------------------------------------------- |
| Front    | Nuxt 4, Next.js, SPA Vite                               | **Nuxt 4**                                     |
| API      | Hono, Fastify, NestJS, Nitro seul                       | **Hono**                                       |
| Jobs     | BullMQ, Temporal, Kafka                                 | **BullMQ** (Temporal réévalué en v2)           |
| BDD      | Postgres + pgvector, Postgres + base vectorielle dédiée | **Postgres 16 + pgvector**                     |
| ORM      | Drizzle, Prisma                                         | **Drizzle**                                    |
| Auth     | Better Auth, Auth0, Clerk                               | **Better Auth** (auto-hébergé)                 |
| LLM      | Claude, autres fournisseurs                             | **Claude** (Haiku 5.5 / Sonnet 5.5 / Opus 5.5) |
| Paiement | Stripe, Paddle                                          | **Stripe Billing**                             |
| Monorepo | pnpm + Turborepo, Nx                                    | **pnpm + Turborepo**                           |

## Décision

- **Runtime** : Node.js 24 LTS, TypeScript strict, ESM partout.
- **Monorepo** : pnpm workspaces + Turborepo.
  `apps/web`, `apps/api`, `apps/worker`, `apps/worker-py`, `packages/{schemas,prompts,fsrs,ui,i18n}`.
- **Web** : Nuxt 4 (Vue 3.5), `@nuxtjs/i18n`, Tailwind 4, Reka UI. Rendu Markdown + KaTeX + Shiki,
  assaini par DOMPurify.
- **API** : Hono sur Node, validation Zod avec schémas partagés (`packages/schemas`), SSE natif.
  L'API reste distincte du serveur Nuxt pour scaler indépendamment des workers.
- **Workers** : BullMQ sur Redis/Valkey (TypeScript) ; un worker Python isolé pour le parsing lourd
  (PyMuPDF, python-pptx), appelé via la file.
- **Données** : PostgreSQL 16 + pgvector, Drizzle ORM, migrations versionnées, RLS en défense en
  profondeur.
- **Fichiers** : stockage objet S3-compatible hébergé UE (fournisseur : ADR-0002), URLs pré-signées.
- **IA** : Claude via l'API Anthropic ; routage Haiku → Sonnet → Opus ; prompt caching du contexte
  document ; Batch API pour les générations non urgentes. Identifiants de modèles centralisés dans
  `packages/prompts`.
- **Observabilité** : OpenTelemetry, Sentry, Umami auto-hébergé.
- **Tests** : Vitest (unitaires/intégration), Playwright (E2E), pytest pour le worker Python.

## Conséquences

**Positives**

- Un seul langage (TS) sur front, API et workers ; contrats Zod partagés.
- SSR et i18n natifs pour le SEO multilingue.
- Pas de dépendance SaaS pour l'auth ni pour l'analytics → maîtrise RGPD.
- Embeddings dans la même base : moins d'infrastructure.

**Négatives / risques**

- Deux runtimes (Node + Python) à maintenir pour le parsing.
- pgvector devra être réévalué au-delà de ~10 M de chunks.
- BullMQ limite l'orchestration de workflows complexes (réévaluation Temporal en v2).

## Suites

- ADR-0002 : hébergeur UE et résidence des données (STU-007).
- ADR-0003 : build de production de l'API et du worker (STU-050).
- ADR-0004 : fournisseur STT (après STU-015).
