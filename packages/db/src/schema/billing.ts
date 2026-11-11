import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { generations } from "./generations.ts";
import { users } from "./identity.ts";
import { appRole, currentUserId } from "./rls.ts";

const tz = { withTimezone: true } as const;

export const planCode = pgEnum("plan_code", ["free", "plus", "ultra"]);
export const subscriptionStatus = pgEnum("subscription_status", [
  "incomplete",
  "trialing",
  "active",
  "past_due",
  "canceled",
]);
export const ledgerReason = pgEnum("ledger_reason", [
  "monthly_grant",
  "purchase",
  "reservation",
  "adjustment",
  "refund",
  // Remise à zéro mensuelle : les crédits non utilisés du mois précédent sont retirés.
  "expiry",
]);

export const plans = pgTable(
  "plans",
  {
    id: uuid().primaryKey().defaultRandom(),
    code: planCode().notNull().unique("plans_code_unique"),
    monthlyCredits: integer().notNull(),
    features: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    check("plans_monthly_credits_non_negative", sql`${t.monthlyCredits} >= 0`),
    pgPolicy("plans_read_all", { to: appRole, for: "select", using: sql`true` }),
  ],
);

/** Écrit uniquement par les webhooks Stripe (rôle privilégié) ; lecture par le propriétaire. */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    stripeSubscriptionId: text(),
    status: subscriptionStatus().notNull(),
    currentPeriodEnd: timestamp(tz),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    unique("subscriptions_stripe_subscription_id_unique").on(t.stripeSubscriptionId),
    index("subscriptions_user_idx").on(t.userId),
    index("subscriptions_plan_idx").on(t.planId),
    pgPolicy("subscriptions_owner_select", {
      to: appRole,
      for: "select",
      using: sql`${t.userId} = ${currentUserId}`,
    }),
  ],
);

/**
 * Ledger de crédits append-only : le solde est la somme des `delta`.
 * - Écritures par le service billing (rôle privilégié), idempotentes via `idempotency_key`
 *   (ex. `reserve:<generation_id>`, `stripe:<event_id>`).
 * - UPDATE interdit par trigger, sauf le SET NULL de `generation_id` (migration 0002).
 * - DELETE uniquement par cascade de la purge RGPD d'un compte.
 */
export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    delta: integer().notNull(),
    reason: ledgerReason().notNull(),
    idempotencyKey: text().notNull(),
    generationId: uuid().references(() => generations.id, { onDelete: "set null" }),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    unique("credit_ledger_idempotency_key_unique").on(t.idempotencyKey),
    check("credit_ledger_delta_non_zero", sql`${t.delta} <> 0`),
    index("credit_ledger_user_created_idx").on(t.userId, t.createdAt),
    // Le solde (somme des delta) se lit dans l'index, sans visiter la table.
    index("credit_ledger_user_delta_idx").on(t.userId, t.delta),
    index("credit_ledger_generation_idx")
      .on(t.generationId)
      .where(sql`${t.generationId} is not null`),
    pgPolicy("credit_ledger_owner_select", {
      to: appRole,
      for: "select",
      using: sql`${t.userId} = ${currentUserId}`,
    }),
  ],
);
