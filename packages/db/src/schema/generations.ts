import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { GenerationType } from "@studia/schemas";
import { documents } from "./documents.ts";
import { users } from "./identity.ts";
import { appRole, currentUserId } from "./rls.ts";

const tz = { withTimezone: true } as const;

/** Source unique : l'enum Zod partagé avec l'API et le worker. */
export const generationType = pgEnum(
  "generation_type",
  GenerationType.options as [GenerationType, ...GenerationType[]],
);
export const generationStatus = pgEnum("generation_status", [
  "queued",
  "running",
  "succeeded",
  "failed",
  "canceled",
]);

/**
 * Créées par la fonction studia_start_generation, appelée par l'API sous withUser (ADR-0008),
 * mises à jour par le worker. Lecture seule pour l'élève : coûts, tokens et drapeaux de
 * modération ne sont jamais modifiables par lui.
 */
export const generations = pgTable(
  "generations",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    documentId: uuid().references(() => documents.id, { onDelete: "set null" }),
    /**
     * Exercice guidé par le tuteur (ADR-0009) : chaque message de l'élève est une génération
     * rattachée à la première, qui porte l'énoncé et le crédit. Null pour cette première.
     */
    conversationId: uuid().references((): AnyPgColumn => generations.id, { onDelete: "cascade" }),
    /** Mode examen, fixé au premier tour et recopié sur les suivants : jamais de réponse donnée. */
    examMode: boolean().notNull().default(false),
    type: generationType().notNull(),
    model: text().notNull(),
    status: generationStatus().notNull().default("queued"),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    cachedTokens: integer().notNull().default(0),
    costMicroEur: bigint({ mode: "number" }).notNull().default(0),
    /** Énoncé saisi par l'élève (génération sans document). Donnée personnelle : purgée avec le compte. */
    input: text(),
    /** Résultat validé par Zod (étapes de la solution…), pour le réafficher après la diffusion. */
    output: jsonb().$type<unknown>(),
    moderationFlags: jsonb().$type<string[]>().notNull().default([]),
    error: text(),
    createdAt: timestamp(tz).notNull().defaultNow(),
    finishedAt: timestamp(tz),
  },
  (t) => [
    index("generations_user_created_idx").on(t.userId, t.createdAt),
    index("generations_document_idx")
      .on(t.documentId)
      .where(sql`${t.documentId} is not null`),
    index("generations_conversation_idx")
      .on(t.conversationId, t.createdAt)
      .where(sql`${t.conversationId} is not null`),
    // Comptage des générations en cours au démarrage (studia_start_generation).
    index("generations_active_idx")
      .on(t.userId)
      .where(sql`${t.status} in ('queued', 'running')`),
    check(
      "generations_usage_non_negative",
      sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.cachedTokens} >= 0 and ${t.costMicroEur} >= 0`,
    ),
    check("generations_input_length", sql`${t.input} is null or char_length(${t.input}) <= 4000`),
    check(
      "generations_finished_after_created",
      sql`${t.finishedAt} is null or ${t.finishedAt} >= ${t.createdAt}`,
    ),
    pgPolicy("generations_owner_select", {
      to: appRole,
      for: "select",
      using: sql`${t.userId} = ${currentUserId}`,
    }),
  ],
);
