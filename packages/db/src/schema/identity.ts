import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgEnum,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { appRole, currentUserId } from "./rls.ts";

const tz = { withTimezone: true } as const;

export const ageBand = pgEnum("age_band", ["u15", "15_17", "adult"]);
export const userRole = pgEnum("user_role", ["student", "teacher", "admin"]);
export const consentPurpose = pgEnum("consent_purpose", [
  "analytics",
  "marketing",
  "training_opt_in",
]);
export const guardianConsentMethod = pgEnum("guardian_consent_method", ["email_double_opt_in"]);

/**
 * Création, rôle, tranche d'âge, email et suppression : service identity (rôle privilégié).
 * L'élève ne peut modifier que `display_name` et `locale` (GRANT par colonnes, migration 0002).
 */
export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull(),
    displayName: text(),
    birthYear: smallint(),
    ageBand: ageBand().notNull(),
    role: userRole().notNull().default("student"),
    locale: text().notNull().default("fr"),
    createdAt: timestamp(tz).notNull().defaultNow(),
    deletedAt: timestamp(tz),
  },
  (t) => [
    uniqueIndex("users_email_lower_unique")
      .on(sql`lower(${t.email})`)
      .where(sql`${t.deletedAt} is null`),
    check("users_birth_year_range", sql`${t.birthYear} between 1900 and 2100`),
    pgPolicy("users_self_select", {
      to: appRole,
      for: "select",
      using: sql`${t.id} = ${currentUserId} and ${t.deletedAt} is null`,
    }),
    pgPolicy("users_self_update", {
      to: appRole,
      for: "update",
      using: sql`${t.id} = ${currentUserId} and ${t.deletedAt} is null`,
      withCheck: sql`${t.id} = ${currentUserId}`,
    }),
  ],
);

/**
 * Consentement parental (RGPD art. 8, < 15 ans en France).
 * Écrit uniquement par le service de double opt-in ; l'élève ne fait que lire son statut.
 */
export const guardianConsents = pgTable(
  "guardian_consents",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    guardianEmail: text().notNull(),
    method: guardianConsentMethod().notNull().default("email_double_opt_in"),
    requestedAt: timestamp(tz).notNull().defaultNow(),
    grantedAt: timestamp(tz),
    revokedAt: timestamp(tz),
    /** Empreinte de la preuve (horodatage + jeton de double opt-in), pas la preuve elle-même. */
    evidenceHash: text(),
  },
  (t) => [
    index("guardian_consents_user_idx").on(t.userId),
    pgPolicy("guardian_consents_owner_select", {
      to: appRole,
      for: "select",
      using: sql`${t.userId} = ${currentUserId}`,
    }),
  ],
);

/** Journal de consentements (preuve) : append-only, l'élève lit et ajoute, sans modifier. */
export const consents = pgTable(
  "consents",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: consentPurpose().notNull(),
    granted: boolean().notNull(),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    index("consents_user_created_idx").on(t.userId, t.createdAt),
    pgPolicy("consents_owner_select", {
      to: appRole,
      for: "select",
      using: sql`${t.userId} = ${currentUserId}`,
    }),
    pgPolicy("consents_owner_insert", {
      to: appRole,
      for: "insert",
      withCheck: sql`${t.userId} = ${currentUserId}`,
    }),
  ],
);
