import { sql } from "drizzle-orm";
import {
  bigint,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./identity.ts";
import { authRole } from "./rls.ts";

const tz = { withTimezone: true } as const;

/**
 * Tables techniques de Better Auth (ADR-0004). Noms des propriétés imposés par Better Auth.
 * Réservées au rôle studia_auth : studia_app n'a aucun GRANT dessus (migration 0005),
 * la RLS est activée par défense en profondeur. Exception assumée à la checklist RLS
 * (« pas de for all ») : rôle de service sans notion de tenant, le filtre utile est le GRANT.
 */
const authOnly = (name: string) =>
  pgPolicy(name, { to: authRole, for: "all", using: sql`true`, withCheck: sql`true` });

/** Sessions (cookie httpOnly) : le jeton n'est jamais exposé à l'élève via l'API. */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    expiresAt: timestamp(tz).notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: timestamp(tz).notNull().defaultNow(),
    updatedAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    index("sessions_user_idx").on(t.userId),
    index("sessions_expires_idx").on(t.expiresAt),
    authOnly("sessions_auth_all"),
  ],
);

/** Comptes liés (Google, magic link). Jetons OAuth chiffrés par Better Auth. */
export const accounts = pgTable(
  "accounts",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp(tz),
    refreshTokenExpiresAt: timestamp(tz),
    scope: text(),
    /** Inutilisé (pas de mot de passe), présent car attendu par Better Auth. */
    password: text(),
    createdAt: timestamp(tz).notNull().defaultNow(),
    updatedAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    index("accounts_user_idx").on(t.userId),
    // Un compte externe n'est lié qu'à un seul utilisateur.
    uniqueIndex("accounts_provider_account_unique").on(t.providerId, t.accountId),
    authOnly("accounts_auth_all"),
  ],
);

/** Jetons à usage unique (magic link, état OAuth), stockés hachés. */
export const verifications = pgTable(
  "verifications",
  {
    id: uuid().primaryKey().defaultRandom(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp(tz).notNull(),
    createdAt: timestamp(tz).notNull().defaultNow(),
    updatedAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    index("verifications_identifier_idx").on(t.identifier),
    index("verifications_expires_idx").on(t.expiresAt),
    authOnly("verifications_auth_all"),
  ],
);

/** Compteurs de limitation de débit des routes d'auth (partagés entre instances). */
export const rateLimits = pgTable(
  "rate_limits",
  {
    id: uuid().primaryKey().defaultRandom(),
    key: text().notNull().unique(),
    count: integer().notNull(),
    /** Horodatage en millisecondes (format imposé par Better Auth). */
    lastRequest: bigint({ mode: "number" }).notNull(),
  },
  () => [authOnly("rate_limits_auth_all")],
);
