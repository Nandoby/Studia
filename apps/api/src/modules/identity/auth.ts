import { BlockList, isIPv6 } from "node:net";
import { accounts, rateLimits, sessions, users, verifications, type Db } from "@studia/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";
import type { ApiConfig } from "../../config.ts";
import type { Mailer } from "./mailer.ts";

/** En-tête interne portant l'IP réelle du client, posé par l'API (jamais fourni par le client). */
export const CLIENT_IP_HEADER = "x-studia-client-ip";

export interface AuthSession {
  userId: string;
  /** En-têtes à renvoyer (cookie de session prolongé), le cas échéant. */
  headers: Headers | null;
}

/** Ce dont le reste de l'API a besoin de l'authentification. */
export interface AuthService {
  /** Routes Better Auth (`/api/auth/*`). `clientIp` : adresse de la socket, si connue. */
  handler(request: Request, clientIp: string | undefined): Promise<Response>;
  getSession(headers: Headers): Promise<AuthSession | null>;
}

export interface AuthDeps {
  config: Pick<ApiConfig, "env" | "webOrigin" | "auth">;
  /** Connexion avec le rôle studia_auth (AUTH_DATABASE_URL). */
  authDb: Db;
  mailer: Mailer;
}

const SESSION_DAYS = 7;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Origine locale d'où vient la requête (`http://localhost:3002`), ou `null`. En développement,
 * Nuxt change de port quand le sien est pris : le site n'est alors plus à `WEB_ORIGIN`.
 */
export function localOriginOf(headers: Headers | undefined): string | null {
  const value = headers?.get("origin");
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
    return local ? url.origin : null;
  } catch {
    return null;
  }
}

export function createBetterAuth({ config, authDb, mailer }: AuthDeps) {
  const behindProxy = config.auth.trustedProxies.length > 0;
  // Développement seulement : le site local est accepté quel que soit son port, et le lien
  // magique y ramène. Partout ailleurs, seule `WEB_ORIGIN` compte.
  const anyLocalPort = config.env === "development";
  return betterAuth({
    appName: "Studia",
    baseURL: config.auth.baseUrl,
    basePath: "/api/auth",
    secret: config.auth.secret,
    // Origines autorisées pour les requêtes avec cookie (CSRF) et les redirections.
    trustedOrigins: (request) => {
      const local = anyLocalPort ? localOriginOf(request?.headers) : null;
      return local ? [config.webOrigin, local] : [config.webOrigin];
    },
    database: drizzleAdapter(authDb, {
      provider: "pg",
      schema: { users, sessions, accounts, verifications, rateLimits },
    }),
    user: { modelName: "users", fields: { name: "displayName" } },
    session: {
      modelName: "sessions",
      expiresIn: 60 * 60 * 24 * SESSION_DAYS,
      updateAge: 60 * 60 * 24,
    },
    account: {
      modelName: "accounts",
      encryptOAuthTokens: true,
      // Un compte Google rejoint le compte lien magique existant seulement si Google certifie
      // l'email (pas de trustedProviders : il sauterait ce contrôle → prise de compte).
      accountLinking: { enabled: true },
    },
    verification: { modelName: "verifications" },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "rateLimits",
      window: 60,
      max: 60,
    },
    socialProviders: config.auth.google
      ? {
          google: {
            clientId: config.auth.google.clientId,
            clientSecret: config.auth.google.clientSecret,
            prompt: "select_account",
          },
        }
      : {},
    plugins: [
      magicLink({
        expiresIn: 60 * 10,
        storeToken: "hashed",
        // Par IP : 5 demandes de lien toutes les 10 minutes (plus seulement en test E2E).
        rateLimit: { window: 60 * 10, max: config.auth.magicLinkRateMax },
        sendMagicLink: ({ email, url }, ctx) => {
          const local = anyLocalPort ? localOriginOf(ctx?.request?.headers) : null;
          if (!local) return mailer.sendMagicLink({ to: email, url });
          const link = new URL(url);
          return mailer.sendMagicLink({ to: email, url: local + link.pathname + link.search });
        },
      }),
    ],
    advanced: {
      database: { generateId: "uuid" },
      cookiePrefix: "studia",
      useSecureCookies: config.env === "production",
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
      // Explicites : sinon Better Auth désactive ces contrôles quand il détecte un
      // environnement de test, et nos tests ne vérifieraient plus le comportement réel.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      ipAddress: behindProxy
        ? { ipAddressHeaders: ["x-forwarded-for"], trustedProxies: config.auth.trustedProxies }
        : { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    telemetry: { enabled: false },
  });
}

/** Liste des proxys de confiance (IP ou CIDR, déjà validés par la config). */
export function proxyList(entries: string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [addr = "", prefix] = entry.split("/");
    const type = isIPv6(addr) ? "ipv6" : "ipv4";
    if (prefix === undefined) list.addAddress(addr, type);
    else list.addSubnet(addr, Number(prefix), type);
  }
  return list;
}

function isFromProxy(list: BlockList, ip: string | undefined): boolean {
  if (!ip) return false;
  const addr = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  return list.check(addr, isIPv6(addr) ? "ipv6" : "ipv4");
}

export function createAuthService(deps: AuthDeps): AuthService {
  const auth = createBetterAuth(deps);
  const proxies = proxyList(deps.config.auth.trustedProxies);
  const behindProxy = deps.config.auth.trustedProxies.length > 0;

  // Développement seulement : Better Auth redirige vers `BETTER_AUTH_URL` après le lien magique.
  // La redirection devient relative, pour rester sur le port où le site tourne vraiment.
  const base = deps.config.auth.baseUrl;
  const keepLocalPort = deps.config.env === "development";
  async function stayOnSite(pending: Promise<Response>): Promise<Response> {
    const response = await pending;
    const location = response.headers.get("location");
    if (!keepLocalPort || !location?.startsWith(`${base}/`)) return response;
    const path = location.slice(base.length);
    // « //hôte » ou « /\hôte » partirait vers un autre site : la redirection reste absolue.
    if (!/^\/(?![/\\])/.test(path)) return response;
    const headers = new Headers(response.headers);
    headers.set("location", path);
    return new Response(response.body, { status: response.status, headers });
  }

  function handle(request: Request, clientIp: string | undefined): Promise<Response> {
    const headers = new Headers(request.headers);
    if (behindProxy) {
      // X-Forwarded-For n'est cru que s'il vient d'un proxy déclaré ; sinon (accès direct),
      // on le remplace par l'adresse de la socket.
      if (isFromProxy(proxies, clientIp)) return auth.handler(request);
      headers.delete("x-forwarded-for");
      if (clientIp) headers.set("x-forwarded-for", clientIp);
      return auth.handler(new Request(request, { headers }));
    }
    // Sans proxy : seule l'adresse de la socket fait foi (un client ne peut pas usurper
    // une autre IP pour contourner la limitation de débit).
    headers.delete(CLIENT_IP_HEADER);
    if (clientIp) headers.set(CLIENT_IP_HEADER, clientIp);
    return auth.handler(new Request(request, { headers }));
  }

  return {
    handler: (request, clientIp) => stayOnSite(handle(request, clientIp)),
    async getSession(headers) {
      const result = await auth.api.getSession({ headers, returnHeaders: true });
      if (!result.response) return null;
      return { userId: result.response.user.id, headers: result.headers ?? null };
    },
  };
}
