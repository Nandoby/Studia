import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { users } from "./identity.ts";
import { appRole, currentUserId } from "./rls.ts";

const tz = { withTimezone: true } as const;

/** Dimension des embeddings (modèle multilingue, cf. ARCHITECTURE.md). */
export const EMBEDDING_DIMENSIONS = 1024;

export const documentKind = pgEnum("document_kind", [
  "image",
  "pdf",
  "slides",
  "audio",
  "live",
  "youtube",
  "text",
]);
export const documentStatus = pgEnum("document_status", [
  "uploaded",
  "processing",
  "ready",
  "failed",
]);

/**
 * L'élève crée, renomme et supprime ses documents. Les champs techniques (`storage_key`,
 * `status`, `retention_until`, `deleted_at`, `error`…) sont réservés au serveur : GRANT par
 * colonnes pour UPDATE (migration 0002) et WITH CHECK à l'insertion.
 */
export const documents = pgTable(
  "documents",
  {
    id: uuid().primaryKey().defaultRandom(),
    ownerId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: documentKind().notNull(),
    title: text().notNull(),
    storageKey: text(),
    mime: text(),
    bytes: bigint({ mode: "number" }),
    pageCount: integer(),
    durationS: integer(),
    language: text(),
    subject: text(),
    status: documentStatus().notNull().default("uploaded"),
    error: text(),
    /** Lecture du fichier par le modèle (STU-018) : modèle utilisé et coût, pour le suivi. */
    ingestModel: text(),
    ingestCostMicroEur: bigint({ mode: "number" }),
    /** Début de la lecture en cours : repère les lectures restées bloquées. */
    ingestStartedAt: timestamp(tz),
    /** Date de purge du fichier brut (30 jours par défaut). */
    retentionUntil: timestamp(tz),
    createdAt: timestamp(tz).notNull().defaultNow(),
    deletedAt: timestamp(tz),
  },
  (t) => [
    index("documents_owner_created_idx").on(t.ownerId, t.createdAt),
    // Dépôts annoncés mais pas encore confirmés (STU-016).
    index("documents_pending_idx")
      .on(t.ownerId, t.createdAt)
      .where(sql`${t.storageKey} is null`),
    index("documents_retention_idx")
      .on(t.retentionUntil)
      .where(sql`${t.retentionUntil} is not null`),
    // Balai des lectures (STU-018) : seuls les documents en transit figurent dans ces index.
    index("documents_ingest_running_idx")
      .on(t.ingestStartedAt)
      .where(sql`${t.status} = 'processing'`),
    index("documents_ingest_waiting_idx")
      .on(t.createdAt)
      .where(
        sql`${t.status} = 'uploaded' and ${t.kind} = 'image' and ${t.storageKey} is not null and ${t.deletedAt} is null`,
      ),
    check(
      "documents_sizes_non_negative",
      sql`coalesce(${t.bytes}, 0) >= 0 and coalesce(${t.pageCount}, 0) >= 0 and coalesce(${t.durationS}, 0) >= 0`,
    ),
    pgPolicy("documents_owner_select", {
      to: appRole,
      for: "select",
      using: sql`${t.ownerId} = ${currentUserId} and ${t.deletedAt} is null`,
    }),
    pgPolicy("documents_owner_insert", {
      to: appRole,
      for: "insert",
      withCheck: sql`${t.ownerId} = ${currentUserId}
        and ${t.storageKey} is null and ${t.status} = 'uploaded' and ${t.error} is null
        and ${t.retentionUntil} is null and ${t.deletedAt} is null
        and ${t.ingestModel} is null and ${t.ingestCostMicroEur} is null
        and ${t.ingestStartedAt} is null
        and (select studia_current_user_has_full_access())`,
      // Mode restreint (STU-012, ADR-0005) : pas de dépôt sans âge déclaré, ni pour un
      // moins de 15 ans sans consentement parental actif. Fonction créée par la migration 0006.
    }),
    pgPolicy("documents_owner_update", {
      to: appRole,
      for: "update",
      using: sql`${t.ownerId} = ${currentUserId} and ${t.deletedAt} is null`,
      withCheck: sql`${t.ownerId} = ${currentUserId}`,
    }),
    pgPolicy("documents_owner_delete", {
      to: appRole,
      for: "delete",
      using: sql`${t.ownerId} = ${currentUserId}`,
    }),
  ],
);

/** Visible si le document parent l'est (la RLS de `documents` s'applique dans la sous-requête). */
const ownsParentDocument = (documentId: unknown) =>
  sql`exists (select 1 from ${documents} where ${documents.id} = ${documentId})`;

/** Écrites par le worker d'ingestion ; lecture seule pour l'élève. */
export const documentPages = pgTable(
  "document_pages",
  {
    id: uuid().primaryKey().defaultRandom(),
    documentId: uuid()
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    pageIndex: integer().notNull(),
    textMd: text(),
    imageKey: text(),
  },
  (t) => [
    uniqueIndex("document_pages_document_page_unique").on(t.documentId, t.pageIndex),
    // Cible de la FK composite de `chunks` : une page ne peut appartenir qu'à son document.
    unique("document_pages_document_id_id_unique").on(t.documentId, t.id),
    check("document_pages_page_index_non_negative", sql`${t.pageIndex} >= 0`),
    pgPolicy("document_pages_select_via_document", {
      to: appRole,
      for: "select",
      using: ownsParentDocument(t.documentId),
    }),
  ],
);

/**
 * Illustrations repérées sur la photo d'un cours (STU-101) : schéma, carte, figure… découpées
 * par le worker et rangées à part dans le stockage (`figureKey`, jamais enregistrée ici). Écrites
 * par le worker d'ingestion ; lecture seule pour l'élève, via le document parent.
 */
export const documentFigures = pgTable(
  "document_figures",
  {
    id: uuid().primaryKey().defaultRandom(),
    documentId: uuid()
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    /** Rang de la figure dans le document, à partir de 1 : celui de sa clé de stockage. */
    figureIndex: integer().notNull(),
    pageIndex: integer().notNull(),
    /** Courte description écrite par le modèle : donnée non fiable. */
    label: text().notNull(),
    /** Décoration (icône, cadre) : montrée avec la photo, jamais dans une fiche. */
    decorative: boolean().notNull().default(false),
    width: integer().notNull(),
    height: integer().notNull(),
  },
  (t) => [
    uniqueIndex("document_figures_document_figure_unique").on(t.documentId, t.figureIndex),
    check(
      "document_figures_ranges",
      sql`${t.figureIndex} >= 1 and ${t.pageIndex} >= 0 and ${t.width} > 0 and ${t.height} > 0 and char_length(${t.label}) <= 200`,
    ),
    pgPolicy("document_figures_select_via_document", {
      to: appRole,
      for: "select",
      using: ownsParentDocument(t.documentId),
    }),
  ],
);

/** Écrits par le worker d'ingestion ; lecture seule pour l'élève. */
export const chunks = pgTable(
  "chunks",
  {
    id: uuid().primaryKey().defaultRandom(),
    documentId: uuid()
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    pageId: uuid(),
    ord: integer().notNull(),
    text: text().notNull(),
    startMs: integer(),
    endMs: integer(),
    embedding: vector({ dimensions: EMBEDDING_DIMENSIONS }),
  },
  (t) => [
    // La page référencée appartient forcément au même document.
    foreignKey({
      name: "chunks_document_page_fk",
      columns: [t.documentId, t.pageId],
      foreignColumns: [documentPages.documentId, documentPages.id],
    }).onDelete("cascade"),
    index("chunks_document_ord_idx").on(t.documentId, t.ord),
    index("chunks_page_idx")
      .on(t.pageId)
      .where(sql`${t.pageId} is not null`),
    index("chunks_embedding_hnsw_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
    check("chunks_ord_non_negative", sql`${t.ord} >= 0`),
    check(
      "chunks_time_range",
      sql`${t.startMs} is null or ${t.endMs} is null or (${t.startMs} >= 0 and ${t.startMs} <= ${t.endMs})`,
    ),
    pgPolicy("chunks_select_via_document", {
      to: appRole,
      for: "select",
      using: ownsParentDocument(t.documentId),
    }),
  ],
);
