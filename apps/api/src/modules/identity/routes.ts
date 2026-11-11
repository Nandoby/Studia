import { eq, users, withUser, type Db } from "@studia/db";
import {
  DeclareAgeRequest,
  GuardianConsentRequest,
  GuardianTokenRequest,
  MeResponse,
} from "@studia/schemas";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import { loadAccess } from "./access.ts";
import type { AuthService } from "./auth.ts";
import { ConsentError, type ConsentService } from "./consent.ts";
import { requireSession, type AuthedEnv } from "./session.ts";

export interface IdentityRoutesDeps {
  auth: AuthService;
  /** Connexion studia_api : toute lecture passe par withUser() (RLS). */
  apiDb: Db;
  consent: ConsentService;
  /** Adresse IP de la socket cliente (limitation de débit). */
  clientIp?: (c: Context) => string | undefined;
}

/** Demandes envoyées au tuteur, par IP (création de comptes en série). */
const REQUEST_LIMIT = { windowMs: 60 * 60 * 1000, max: 10 };
/** Routes publiques du tuteur, par IP (protège le pool studia_auth partagé avec la connexion). */
const GUARDIAN_LIMIT = { windowMs: 10 * 60 * 1000, max: 30 };

const ipOf = (deps: Pick<IdentityRoutesDeps, "clientIp">, c: Context) =>
  deps.clientIp?.(c) ?? "unknown";

const ERROR_STATUS: Record<ConsentError["code"], ContentfulStatusCode> = {
  age_already_declared: 409,
  invalid_birth_date: 422,
  consent_not_required: 409,
  consent_already_granted: 409,
  guardian_is_student: 422,
  too_many_requests: 429,
  invalid_token: 404,
};

async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | null> {
  const body: unknown = await c.req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

function consentError(c: Context, err: unknown) {
  if (err instanceof ConsentError) return c.json({ error: err.code }, ERROR_STATUS[err.code]);
  throw err;
}

async function readMe(apiDb: Db, userId: string): Promise<MeResponse | null> {
  const [row] = await withUser(apiDb, userId, (tx) =>
    tx
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        locale: users.locale,
        role: users.role,
      })
      .from(users)
      .where(eq(users.id, userId)),
  );
  const state = await loadAccess(apiDb, userId);
  // Compte supprimé entre-temps : la RLS le masque.
  if (!row || !state) return null;
  return MeResponse.parse({
    ...row,
    // Better Auth enregistre un nom vide pour un lien magique.
    displayName: row.displayName || null,
    ...state,
  });
}

/** Routes de l'utilisateur connecté : /v1/me… */
export function meRoutes(deps: IdentityRoutesDeps) {
  const { auth, apiDb, consent } = deps;
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(auth));

  routes.get("/", async (c) => {
    const me = await readMe(apiDb, c.get("userId"));
    return me ? c.json(me) : c.json({ error: "unauthorized" }, 401);
  });

  routes.post("/age", async (c) => {
    const body = await parseBody(c, DeclareAgeRequest);
    if (!body) return c.json({ error: "invalid_request" }, 400);
    try {
      await consent.declareAge(c.get("userId"), { year: body.birthYear, month: body.birthMonth });
    } catch (err) {
      return consentError(c, err);
    }
    const me = await readMe(apiDb, c.get("userId"));
    return me ? c.json(me) : c.json({ error: "unauthorized" }, 401);
  });

  routes.post("/guardian-consent", async (c) => {
    const body = await parseBody(c, GuardianConsentRequest);
    if (!body) return c.json({ error: "invalid_request" }, 400);
    if (!(await consent.allow(`consent-request:${ipOf(deps, c)}`, REQUEST_LIMIT))) {
      return c.json({ error: "too_many_requests" }, 429);
    }
    try {
      await consent.requestGuardianConsent(c.get("userId"), body.guardianEmail);
    } catch (err) {
      return consentError(c, err);
    }
    return c.json({ status: "sent" }, 202);
  });

  return routes;
}

/** Routes publiques du tuteur : le jeton (256 bits) fait office d'autorisation. */
export function guardianRoutes(deps: Pick<IdentityRoutesDeps, "consent" | "clientIp">) {
  const { consent } = deps;
  const routes = new Hono();

  routes.use(async (c, next) => {
    if (!(await consent.allow(`guardian:${ipOf(deps, c)}`, GUARDIAN_LIMIT))) {
      return c.json({ error: "too_many_requests" }, 429);
    }
    await next();
  });

  routes.post("/lookup", async (c) => {
    const body = await parseBody(c, GuardianTokenRequest);
    if (!body) return c.json({ error: "invalid_token" }, 404);
    try {
      return c.json(await consent.lookup(body.token));
    } catch (err) {
      return consentError(c, err);
    }
  });

  routes.post("/confirm", async (c) => {
    const body = await parseBody(c, GuardianTokenRequest);
    if (!body) return c.json({ error: "invalid_token" }, 404);
    try {
      return c.json(await consent.confirm(body.token));
    } catch (err) {
      return consentError(c, err);
    }
  });

  // Retrait par le tuteur (STU-062) : même forme, même limite par IP, jeton dédié.
  routes.post("/revocation/lookup", async (c) => {
    const body = await parseBody(c, GuardianTokenRequest);
    if (!body) return c.json({ error: "invalid_token" }, 404);
    try {
      return c.json(await consent.revocationLookup(body.token));
    } catch (err) {
      return consentError(c, err);
    }
  });

  routes.post("/revocation/confirm", async (c) => {
    const body = await parseBody(c, GuardianTokenRequest);
    if (!body) return c.json({ error: "invalid_token" }, 404);
    try {
      return c.json(await consent.revoke(body.token));
    } catch (err) {
      return consentError(c, err);
    }
  });

  return routes;
}
