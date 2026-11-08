# Architecture de Studia

Document vivant. Les décisions qui le fondent sont dans `docs/adr/`.

## Vue d'ensemble

```
                 ┌────────────── Clients ──────────────┐
                 │ Web Nuxt 4 (SSR) │ PWA │ (v2) mobile, extension │
                 └─────────┬───────────────────────────┘
                           │ HTTPS (CDN + WAF)
              ┌────────────▼─────────────┐
              │  apps/web : Nuxt SSR     │  pages, SEO, i18n
              └────────────┬─────────────┘
                           │ REST + SSE
              ┌────────────▼────────────────────────────────────┐
              │ apps/api : Hono                                  │
              │ auth · quotas · billing · gateway SSE            │
              │ modules : identity, documents, study, artifacts, │
              │           teacher, platform                      │
              └──┬─────────┬──────────┬───────────┬──────────────┘
                 │         │          │           │
           Postgres +   Redis       S3 UE      Stripe (webhooks)
           pgvector    (files, rate limit, pub/sub des tokens)
                 ▲         │
                 │   ┌─────▼─────────────── apps/worker (BullMQ) ──────┐
                 └───┤ ingest.* → apps/worker-py (parse) → chunk/embed │
                     │ generate.* (solution, notes, deck, quiz, résumé) │
                     │ stt.live · moderation · cost-ledger · purge      │
                     └──────────┬──────────────────────────────────────┘
                                │
                  API Claude (Haiku / Sonnet / Opus) · STT UE · embeddings
```

## Modules (bounded contexts)

| Module       | Responsabilité                                                                       |
| ------------ | ------------------------------------------------------------------------------------ |
| identity     | Utilisateurs, tranche d'âge, consentements, tuteurs légaux, organisations et classes |
| billing      | Plans, abonnements, ledger de crédits, quotas                                        |
| documents    | Upload, ingestion, représentation canonique (pages, chunks, embeddings)              |
| study        | Solveur pas-à-pas, tuteur socratique, conversations                                  |
| artifacts    | Notes, decks et cartes (FSRS), quiz et tentatives                                    |
| teacher (v2) | Classes, partage, détecteur IA et plagiat                                            |
| platform     | Jobs, SSE, modération, audit, rétention                                              |

Règle : un module n'importe pas les internes d'un autre ; il passe par son interface publique.

## Pipeline d'ingestion : un dépôt, plusieurs usages

```
Source ─► upload pré-signé (MIME, magic bytes, taille, ClamAV)
       ─► Document{status=processing}
       ─► normalisation :
            image          → Claude vision (Markdown + LaTeX)
            PDF texte      → PyMuPDF ; PDF scanné → pages en image → vision
            PPTX           → python-pptx (+ rendu en image si visuel)
            audio live     → WebSocket → STT streaming → segments horodatés
            audio / vidéo  → STT batch
            YouTube        → selon l'avis juridique (STU-006)
       ─► représentation canonique : DocumentPage[] + Chunk[]
       ─► embeddings (pgvector) + résumé de section (Haiku) + langue/matière
       ─► Document{status=ready} → événement SSE "document.ready"
```

Toutes les générations partent de la représentation canonique, jamais du fichier brut. Le
contexte du document est mis en cache côté prompt pour réduire le coût des générations suivantes.

## Génération et streaming

- `POST /v1/generations` : contrôle de quota, réservation de crédits, création du job, réponse
  `{generation_id, stream_url}`.
- `GET /v1/generations/:id/stream` (SSE) : événements `status`, `delta`, `step`, `artifact`,
  `usage`, `done`, `error`. Reprise via `Last-Event-ID` (buffer Redis, TTL 10 min).
- Sorties structurées validées par Zod avant persistance et affichage.

### Routage des modèles

| Tâche                                                                         | Modèle               |
| ----------------------------------------------------------------------------- | -------------------- |
| Classification, modération, détection de triche, titres, extraction de cartes | `claude-haiku-5-5`   |
| Solution, tuteur, notes, quiz, résumé                                         | `claude-sonnet-5-5`  |
| Problèmes difficiles, échec de l'auto-vérification, plan Ultra                | `claude-opus-5-5`    |
| Génération en masse non urgente                                               | Sonnet via Batch API |

## Modèle de données (entités principales)

```
users · guardian_consents · consents · organizations · memberships
plans · subscriptions · credit_ledger (append-only)
documents · document_pages · chunks (embedding vector)
generations (modèle, tokens, coût)
conversations · messages
notes · decks · cards · card_states (FSRS) · review_logs
quizzes · quiz_questions · quiz_attempts
feedback · audit_log
```

Index `(user_id, created_at)`, HNSW sur `chunks.embedding`, partitionnement mensuel de
`generations` et `review_logs` à partir de la v1, RLS par `owner_id`.

## Sécurité et conformité

- Mineurs : consentement parental vérifiable en dessous de 15 ans, aucun cookie non essentiel,
  aucun usage des données pour l'entraînement. DPIA avant le lancement (STU-038).
- Contenu des documents traité comme non fiable dans les prompts (prompt injection) ; aucun outil
  à effet de bord exposé au modèle ; Markdown assaini avant rendu.
- Fichiers bruts purgés après 30 jours ; export et suppression du compte en libre-service.
- Hébergement et sous-traitants UE (ADR-0002).

## Organisation du dépôt

```
apps/web         Nuxt 4
apps/api         Hono
apps/worker      BullMQ
apps/worker-py   Parsing Python
packages/schemas Contrats Zod
packages/prompts Prompts versionnés et configuration des modèles
packages/fsrs    Planification des révisions
packages/ui      Design system
packages/i18n    Catalogues de traduction
docs/adr         Décisions d'architecture
```
