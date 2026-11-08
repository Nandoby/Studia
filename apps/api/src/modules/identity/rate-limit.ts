import { rateLimits, sql, type Db } from "@studia/db";

export interface RateLimitRule {
  windowMs: number;
  max: number;
}

/**
 * Limiteur à fenêtre fixe partagé entre instances, dans la table `rate_limits` de Better Auth
 * (clés préfixées `studia:` pour ne pas collisionner). Renvoie vrai si la requête est autorisée.
 * Un seul aller-retour : upsert atomique qui remet le compteur à 1 quand la fenêtre est passée.
 */
export async function hitRateLimit(
  authDb: Db,
  key: string,
  { windowMs, max }: RateLimitRule,
  now = Date.now(),
): Promise<boolean> {
  const fullKey = `studia:${key}`;
  const [row] = await authDb
    .insert(rateLimits)
    .values({ key: fullKey, count: 1, lastRequest: now })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.lastRequest} < ${now - windowMs}
                        then 1 else ${rateLimits.count} + 1 end`,
        lastRequest: sql`case when ${rateLimits.lastRequest} < ${now - windowMs}
                              then ${now} else ${rateLimits.lastRequest} end`,
      },
    })
    .returning({ count: rateLimits.count });
  return (row?.count ?? 1) <= max;
}
