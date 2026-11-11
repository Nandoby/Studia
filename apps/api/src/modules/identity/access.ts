import { eq, guardianConsents, sql, users, withUser, type Db } from "@studia/db";
import type { MeResponse } from "@studia/schemas";
import { currentAgeBand } from "./age.ts";
import { createMiddleware } from "hono/factory";
import type { AuthedEnv } from "./session.ts";

export type Access = MeResponse["access"];
export type GuardianConsentState = MeResponse["guardianConsent"];

export interface UserAccess {
  ageBand: MeResponse["ageBand"];
  access: Access;
  guardianConsent: GuardianConsentState;
}

/**
 * Niveau d'accès de l'utilisateur, lu sous RLS (studia_api → studia_app). « full » vient de la
 * même fonction SQL que celle qui protège les dépôts (studia_current_user_has_full_access) :
 * l'API et la base ne peuvent pas diverger.
 */
export async function loadAccess(apiDb: Db, userId: string): Promise<UserAccess | null> {
  return withUser(apiDb, userId, async (tx) => {
    const [user] = await tx
      .select({
        ageBand: users.ageBand,
        birthYear: users.birthYear,
        birthMonth: users.birthMonth,
        full: sql<boolean>`studia_current_user_has_full_access()`,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) return null;

    const consents = await tx
      .select({
        grantedAt: guardianConsents.grantedAt,
        revokedAt: guardianConsents.revokedAt,
        expiresAt: guardianConsents.expiresAt,
      })
      .from(guardianConsents)
      .where(eq(guardianConsents.userId, userId));

    // Âge du jour (STU-062) : à 15 ans, le consentement n'est plus requis.
    const ageBand = currentAgeBand(user, new Date());
    let guardianConsent: GuardianConsentState = "not_required";
    if (ageBand === "u15") {
      const now = Date.now();
      if (consents.some((c) => c.grantedAt && !c.revokedAt)) guardianConsent = "granted";
      else if (
        consents.some((c) => !c.grantedAt && !c.revokedAt && (c.expiresAt?.getTime() ?? 0) > now)
      )
        guardianConsent = "pending";
      else guardianConsent = "missing";
    }

    const access: Access = ageBand === null ? "onboarding" : user.full ? "full" : "restricted";
    return { ageBand, access, guardianConsent };
  });
}

/**
 * Garde des routes d'étude (dépôt, historique…) : 403 tant que l'accès n'est pas complet.
 * À placer après requireSession. Doublée en base par la policy de dépôt des documents.
 */
export function requireFullAccess(apiDb: Db) {
  return createMiddleware<AuthedEnv>(async (c, next) => {
    const state = await loadAccess(apiDb, c.get("userId"));
    if (!state) return c.json({ error: "unauthorized" }, 401);
    if (state.access === "onboarding") return c.json({ error: "onboarding_required" }, 403);
    if (state.access === "restricted") return c.json({ error: "guardian_consent_required" }, 403);
    await next();
  });
}
