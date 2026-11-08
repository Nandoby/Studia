import { eq, users, withUser, type Db } from "@studia/db";
import { MeResponse } from "@studia/schemas";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { AuthService } from "./auth.ts";

export type AuthedEnv = { Variables: { userId: string } };

/** Exige une session valide ; renvoie 401 sinon. Propage le cookie de session prolongé. */
export function requireSession(auth: AuthService) {
  return createMiddleware<AuthedEnv>(async (c, next) => {
    const session = await auth.getSession(c.req.raw.headers);
    if (!session) return c.json({ error: "unauthorized" }, 401);
    c.set("userId", session.userId);
    await next();
    for (const cookie of session.headers?.getSetCookie() ?? []) {
      c.res.headers.append("set-cookie", cookie);
    }
  });
}

export interface IdentityRoutesDeps {
  auth: AuthService;
  /** Connexion studia_api : toute lecture passe par withUser() (RLS). */
  apiDb: Db;
}

export function identityRoutes({ auth, apiDb }: IdentityRoutesDeps) {
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(auth));

  routes.get("/me", async (c) => {
    const userId = c.get("userId");
    const [row] = await withUser(apiDb, userId, (tx) =>
      tx
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          locale: users.locale,
          role: users.role,
          ageBand: users.ageBand,
        })
        .from(users)
        .where(eq(users.id, userId)),
    );
    // Compte supprimé entre-temps : la RLS le masque.
    if (!row) return c.json({ error: "unauthorized" }, 401);
    return c.json(
      MeResponse.parse({
        ...row,
        // Better Auth enregistre un nom vide pour un lien magique.
        displayName: row.displayName || null,
        onboardingRequired: row.ageBand === null,
      }),
    );
  });

  return routes;
}
