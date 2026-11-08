---
name: postgres-rls-drizzle-hardening
description: "Use when designing or reviewing Postgres row-level security for a multi-tenant app (especially with Drizzle pgPolicy) — checklist of RLS holes that tests usually miss, with fixes and attack tests"
metadata:
  origin: auto-extracted
---

# Durcir une RLS Postgres multi-tenant (Drizzle)

**Extracted:** 2026-11-08
**Context:** App où l'API exécute les requêtes « au nom d'un utilisateur » via un rôle soumis
à la RLS (`SET LOCAL ROLE app_role` + `set_config('app.user_id', …, true)` dans une transaction).
Dans Studia : `withUser()` de `packages/db/src/client.ts`, rôle `studia_app`.

## Problem

Une RLS « owner_id = current_user » en `FOR ALL` + `GRANT SELECT, INSERT, UPDATE, DELETE`
passe les tests d'isolation classiques (A ne voit pas B) mais laisse des failles graves :

- l'utilisateur modifie **ses propres** colonnes sensibles (rôle, tranche d'âge, email) ;
- il supprime sa ligne parente → la cascade (exécutée avec les droits du propriétaire)
  efface des tables censées être en lecture seule pour lui (ledger, abonnements) ;
- il écrit dans des tables « de preuve » (consentement parental, consentements) ;
- il forge des champs serveur (clé de stockage → IDOR sur fichiers, statut, date de purge) ;
- une FK simple laisse un enfant pointer vers la ligne d'un autre tenant (les FK ignorent la RLS) ;
- un trigger append-only `BEFORE UPDATE` casse `ON DELETE SET NULL` d'une FK de la même table.

## Solution

1. **Policies par opération** (`select`, `insert`, `update`, `delete`), jamais `for: "all"`
   par défaut. N'accorder une opération que si l'utilisateur doit vraiment la faire.
2. **GRANT par colonnes** pour UPDATE : `GRANT UPDATE (display_name, locale) ON users TO app_role`.
   Pour INSERT, Drizzle liste toutes les colonnes : préférer un `WITH CHECK` qui impose
   `server_field IS NULL` / `status = 'initial'` plutôt qu'un GRANT INSERT par colonnes.
3. **Tables écrites par le serveur** (pages/chunks ingérés, générations, abonnements, ledger,
   consentement parental) : `GRANT SELECT` seulement ; écritures via le rôle propriétaire.
4. **Aucun DELETE/INSERT sur la table utilisateurs** pour le rôle applicatif ; l'effacement
   RGPD passe par un service privilégié.
5. **Append-only** : trigger `BEFORE UPDATE` qui tolère uniquement le SET NULL d'une FK
   (comparer toutes les autres colonnes `IS NOT DISTINCT FROM`), + trigger `BEFORE TRUNCATE`,
   fonctions avec `SET search_path = pg_catalog`. DELETE laissé à la cascade de purge.
6. **FK composite** pour l'appartenance : `UNIQUE(parent_id, id)` sur la table intermédiaire,
   `FOREIGN KEY (parent_id, child_ref) REFERENCES … (parent_id, id)`.
7. **Clé d'idempotence unique** sur tout ledger écrit par des workers/webhooks qui retentent.
8. **PG16+** : le créateur d'un rôle n'a que ADMIN OPTION → `GRANT app_role TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE`, sinon `SET ROLE` échoue sur un Postgres managé.
   Créer le rôle de façon idempotente (rôle global au cluster) et le déclarer
   `pgRole("app_role").existing()` côté Drizzle.
9. Policies d'enfants via `EXISTS (select 1 from parent where parent.id = child.parent_id)` :
   la RLS du parent s'applique dans la sous-requête. Filtrer aussi `deleted_at IS NULL`.
10. Limites à tracer en ticket : l'API doit se connecter avec un rôle LOGIN non propriétaire
    (sinon injection SQL → `RESET ROLE`), et un index HNSW global + RLS donne des résultats
    vectoriels incomplets (dénormaliser `owner_id` ou `hnsw.iterative_scan`).

## Example

```ts
// Drizzle : policies séparées + colonne serveur bloquée à l'insertion
pgPolicy("documents_owner_insert", {
  to: appRole,
  for: "insert",
  withCheck: sql`${t.ownerId} = ${currentUserId} and ${t.storageKey} is null and ${t.status} = 'uploaded'`,
}),
pgPolicy("documents_owner_update", {
  to: appRole,
  for: "update",
  using: sql`${t.ownerId} = ${currentUserId}`,
  withCheck: sql`${t.ownerId} = ${currentUserId}`,
}),
```

```sql
GRANT SELECT ON users, documents, ledger TO app_role;
GRANT UPDATE (display_name, locale) ON users TO app_role;
GRANT INSERT, DELETE ON documents TO app_role;
GRANT UPDATE (title) ON documents TO app_role;
```

Tests d'intégration (base temporaire `create database …` / `drop … with (force)`), un par attaque :
changer son rôle → `permission denied` ; supprimer son compte → `permission denied` ;
insérer un consentement parental → `permission denied` ; fournir une clé de stockage →
`row-level security` ; enfant vers la page d'un autre document → violation de FK composite ;
supprimer une ligne référencée par le ledger → OK et `generation_id` passe à NULL ;
UPDATE/TRUNCATE du ledger → `append-only` ; écriture rejouée → violation d'unicité.
Drizzle enveloppe l'erreur PG : lire `err.cause.message`.
Référence complète : `packages/db/src/rls.test.ts`, `packages/db/drizzle/0002_grants_triggers.sql`.

## When to Use

- Conception ou revue d'un schéma Postgres multi-tenant avec RLS (Drizzle, Prisma, SQL brut).
- Avant d'ouvrir la PR d'un schéma : passer la checklist 1–10 et écrire un test par attaque.
- Données de mineurs, consentements, crédits/paiements : traiter tout `FOR ALL` comme suspect.
