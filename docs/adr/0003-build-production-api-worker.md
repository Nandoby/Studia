# ADR-0003 — Build de production de l'API et du worker

- **Statut** : Accepté
- **Date** : 2026-11-08
- **Ticket** : STU-050

## Contexte

Les packages internes (`@studia/schemas`, `@studia/prompts`) sont consommés en source TypeScript
(`exports` → `./src/index.ts`). En développement, `tsx` exécute ces sources directement.

La revue de STU-005 a relevé deux blocages pour la production :

- `tsx` est une dépendance de développement : il disparaît avec `pnpm install --prod` ou
  `pnpm deploy --prod`.
- Après `pnpm deploy`, les packages workspace sont copiés dans `node_modules`, où Node refuse le
  type stripping natif (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`).

## Options

1. Mettre `tsx` en dépendance de production : simple, mais transpile à chaque démarrage et garde
   les sources TS dans l'image.
2. Compiler chaque package interne avec `tsc` vers `dist/` et changer leurs `exports` : impose un
   build des packages avant chaque `dev` et `test`.
3. **Bundler l'API et le worker** en incluant les packages `@studia/*`, les dépendances npm restant
   externes.

## Décision

Option 3, avec **tsdown** (`apps/api/tsdown.config.ts`, `apps/worker/tsdown.config.ts`) :

- entrée `src/index.ts`, sortie `dist/index.mjs` (ESM, cible `node24`, source maps) ;
- `deps.alwaysBundle: [/^@studia\//]` : le code interne est inclus dans le bundle ;
- dépendances npm (`hono`, `zod`, `bullmq`…) externes, installées par `pnpm deploy --prod` ;
- `start` = `node --enable-source-maps dist/index.mjs`. `tsx` reste réservé à `dev`.

Les packages internes restent consommés en source : aucun build préalable en développement ni en
test.

## Conséquences

- Artefact de déploiement : `pnpm --filter @studia/api deploy --prod <dossier>` puis
  `node dist/index.mjs`. Vérifié localement : `/health` répond, le worker démarre, `tsx` absent.
- `pnpm build` (Turborepo) construit web, API et worker ; la CI l'exécute.
- Une dépendance npm utilisée uniquement par un package interne doit être déclarée aussi dans
  l'app qui la bundle si elle est importée à l'exécution (sinon elle manquera après `deploy`).
