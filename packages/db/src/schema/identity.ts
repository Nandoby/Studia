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
import { appRole, authRole, currentUserId } from "./rls.ts";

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
 *
 * Table « user » de Better Auth (ADR-0004) : `name` → `display_name`, plus `email_verified`,
 * `image`, `updated_at`. Un compte créé par l'authentification n'a pas encore de tranche
 * d'âge (`age_band` NULL) : elle est déclarée à l'inscription (STU-012), avant tout usage.
 */
export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull(),
    emailVerified: boolean().notNull().default(false),
    displayName: text(),
    image: text(),
    birthYear: smallint(),
    /** 1 à 12. Le jour n'est pas collecté (minimisation) : âge calculé au plus jeune. */
    birthMonth: smallint(),
    ageBand: ageBand(),
    role: userRole().notNull().default("student"),
    locale: text().notNull().default("fr"),
    createdAt: timestamp(tz).notNull().defaultNow(),
    updatedAt: timestamp(tz).notNull().defaultNow(),
    deletedAt: timestamp(tz),
  },
  (t) => [
    uniqueIndex("users_email_lower_unique")
      .on(sql`lower(${t.email})`)
      .where(sql`${t.deletedAt} is null`),
    check("users_birth_year_range", sql`${t.birthYear} between 1900 and 2100`),
    check(
      "users_birth_month_range",
      sql`${t.birthMonth} is null or (${t.birthMonth} between 1 and 12 and ${t.birthYear} is not null)`,
    ),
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
    // Module identity (studia_auth). Un compte supprimé logiquement est invisible : il ne
    // peut plus se connecter, et une nouvelle inscription avec le même email reste possible.
    pgPolicy("users_auth_select", {
      to: authRole,
      for: "select",
      using: sql`${t.deletedAt} is null`,
    }),
    // Création par l'authentification : jamais de rôle élevé ni de données d'âge
    // (Drizzle insère toutes les colonnes, d'où un WITH CHECK plutôt qu'un GRANT par colonnes).
    pgPolicy("users_auth_insert", {
      to: authRole,
      for: "insert",
      withCheck: sql`${t.role} = 'student' and ${t.ageBand} is null and ${t.birthYear} is null
        and ${t.birthMonth} is null and ${t.deletedAt} is null`,
    }),
    // Colonnes modifiables limitées par GRANT (migration 0005).
    pgPolicy("users_auth_update", {
      to: authRole,
      for: "update",
      using: sql`${t.deletedAt} is null`,
      withCheck: sql`${t.deletedAt} is null`,
    }),
  ],
);

/**
 * Consentement parental (RGPD art. 8, < 15 ans en France).
 * Écrit uniquement par le service de double opt-in (studia_auth, ADR-0005) ; l'élève ne fait
 * que lire son statut.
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
    /**
     * SHA-256 du jeton envoyé au tuteur. Effacé quand une nouvelle demande remplace celle-ci ;
     * conservé après confirmation jusqu'à `expires_at` (une seconde confirmation est sans effet).
     */
    tokenHash: text().unique(),
    expiresAt: timestamp(tz),
    grantedAt: timestamp(tz),
    revokedAt: timestamp(tz),
    /** Empreinte de la preuve (horodatage + jeton de double opt-in), pas la preuve elle-même. */
    evidenceHash: text(),
    /**
     * SHA-256 du jeton de retrait (STU-062), posé à la confirmation et envoyé au tuteur dans
     * l'email qui la confirme. Sans expiration : le retrait doit rester aussi simple que l'octroi.
     */
    revokeTokenHash: text().unique(),
  },
  (t) => [
    index("guardian_consents_user_idx").on(t.userId),
    // Une seule demande en attente par élève, même avec des requêtes simultanées.
    uniqueIndex("guardian_consents_one_pending_per_user")
      .on(t.userId)
      .where(sql`${t.grantedAt} is null and ${t.revokedAt} is null and ${t.tokenHash} is not null`),
    // Plafond par destinataire (anti-harcèlement d'une adresse tierce).
    index("guardian_consents_guardian_requested_idx").on(
      sql`lower(${t.guardianEmail})`,
      t.requestedAt,
    ),
    pgPolicy("guardian_consents_owner_select", {
      to: appRole,
      for: "select",
      using: sql`${t.userId} = ${currentUserId}`,
    }),
    // Service de consentement (studia_auth). Une demande naît en attente, et le tuteur ne peut
    // pas être l'élève lui-même (même email). Colonnes modifiables limitées par GRANT (0008).
    pgPolicy("guardian_consents_auth_select", {
      to: authRole,
      for: "select",
      using: sql`true`,
    }),
    pgPolicy("guardian_consents_auth_insert", {
      to: authRole,
      for: "insert",
      // Échec fermé : l'élève doit être visible (actif) ET avoir un autre email que le tuteur.
      // requested_at imposé à now() (le plafond de demandes s'appuie dessus), validité ≤ 7 jours.
      withCheck: sql`${t.grantedAt} is null and ${t.revokedAt} is null and ${t.evidenceHash} is null
        and ${t.tokenHash} is not null
        and ${t.requestedAt} = now()
        and ${t.expiresAt} > now() and ${t.expiresAt} <= now() + interval '7 days'
        and exists (select 1 from users u where u.id = ${t.userId}
                    and lower(u.email) <> lower(${t.guardianEmail}))`,
    }),
    pgPolicy("guardian_consents_auth_update", {
      to: authRole,
      for: "update",
      using: sql`true`,
      withCheck: sql`true`,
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
