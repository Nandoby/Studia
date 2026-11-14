import { randomUUID } from "node:crypto";
import { createDb, eq, users } from "@studia/db";
import { createMemoryEventBus } from "@studia/events";
import { createTestDatabase, type TestDatabase } from "@studia/db/testing";
import { MeResponse } from "@studia/schemas";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { CLIENT_IP_HEADER, createAuthService, localOriginOf } from "./auth.ts";
import { createConsentService } from "./consent.ts";
import { createConsoleMailer, type MagicLinkMessage } from "./mailer.ts";

const silentMailer = createConsoleMailer(() => {});

try {
  process.loadEnvFile(new URL("../../../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

const WEB = "http://localhost:3000";
const API = "http://localhost:3001";

describe.skipIf(!baseUrl)("authentification Better Auth sur un Postgres réel", () => {
  let testDb: TestDatabase;
  let pools: Array<ReturnType<typeof createDb>> = [];
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createApp>;
  const sent: MagicLinkMessage[] = [];
  let ip = "198.51.100.1";

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 1 });
    const authPool = createDb(testDb.urlAs("studia_auth"), { max: 2 });
    const apiPool = createDb(testDb.urlAs("studia_api"), { max: 2 });
    pools = [owner, authPool, apiPool];

    const auth = createAuthService({
      config: {
        env: "test",
        webOrigin: WEB,
        auth: {
          baseUrl: API,
          secret: "s".repeat(40),
          google: null,
          trustedProxies: [],
          magicLinkRateMax: 5,
        },
      },
      authDb: authPool.db,
      mailer: { ...silentMailer, sendMagicLink: async (m) => void sent.push(m) },
    });
    const consent = createConsentService({
      authDb: authPool.db,
      mailer: silentMailer,
      webOrigin: WEB,
    });
    app = createApp({
      webOrigin: WEB,
      auth,
      apiDb: apiPool.db,
      consent,
      events: createMemoryEventBus(),
      queue: { enqueue: async () => {} },
      clientIp: () => ip,
    });
  }, 60_000);

  afterAll(async () => {
    for (const p of pools) await p.close();
    await testDb?.drop();
  });

  // Une IP distincte par test : les compteurs de limitation ne se croisent pas. Un compteur,
  // pas un tirage au hasard (12 tests sur 250 adresses : collision dans ~25 % des runs).
  let nextIp = 0;
  const freshIp = () => `198.51.100.${++nextIp}`;

  beforeEach(() => {
    ip = freshIp();
  });

  function requestLink(email: string, init: { origin?: string; callbackURL?: string } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (init.origin !== undefined) headers.origin = init.origin;
    return app.request(`${API}/api/auth/sign-in/magic-link`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, callbackURL: init.callbackURL ?? `${WEB}/app` }),
    });
  }

  /** Demande un lien, le suit, et renvoie le cookie de session. */
  async function signIn(email: string): Promise<{ cookie: string; setCookie: string }> {
    const before = sent.length;
    const res = await requestLink(email, { origin: WEB });
    expect(res.status).toBe(200);
    const link = sent[before];
    if (!link) throw new Error("aucun lien envoyé");
    expect(link.to).toBe(email);

    const verify = await app.request(link.url, { redirect: "manual" });
    expect(verify.status).toBe(302);
    expect(verify.headers.get("location")).toBe(`${WEB}/app`);
    const setCookie = verify.headers
      .getSetCookie()
      .find((c) => c.startsWith("studia.session_token="));
    if (!setCookie) throw new Error("pas de cookie de session");
    return { cookie: setCookie.split(";")[0] as string, setCookie };
  }

  it("connecte par lien magique et crée un compte élève à compléter", async () => {
    const email = `eleve-${randomUUID()}@example.test`;
    const { cookie } = await signIn(email);

    const me = await app.request(`${API}/v1/me`, { headers: { cookie } });
    expect(me.status).toBe(200);
    const body = MeResponse.parse(await me.json());
    expect(body).toMatchObject({
      email,
      displayName: null,
      role: "student",
      ageBand: null,
      locale: "fr",
      access: "onboarding",
      guardianConsent: "not_required",
    });
  });

  it("pose un cookie de session httpOnly SameSite=Lax", async () => {
    const { setCookie } = await signIn(`cookie-${randomUUID()}@example.test`);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\//);
  });

  it("n'accepte qu'une fois un lien magique", async () => {
    const email = `once-${randomUUID()}@example.test`;
    await signIn(email);
    const link = sent.at(-1);
    const replay = await app.request(link?.url ?? "", { redirect: "manual" });
    expect(replay.headers.getSetCookie().some((c) => c.startsWith("studia.session_token="))).toBe(
      false,
    );
  });

  it("stocke le jeton du lien haché, jamais en clair", async () => {
    const email = `hash-${randomUUID()}@example.test`;
    const before = sent.length;
    await requestLink(email, { origin: WEB });
    const token = new URL(sent[before]?.url ?? "").searchParams.get("token");
    expect(token).toBeTruthy();
    const rows = await owner.db.query.verifications.findMany();
    expect(
      rows.some((r) => r.identifier.includes(token as string) || r.value.includes(token as string)),
    ).toBe(false);
  });

  it("refuse une requête venant d'une autre origine (CSRF)", async () => {
    const res = await requestLink(`csrf-${randomUUID()}@example.test`, {
      origin: "https://evil.example",
    });
    expect(res.status).toBe(403);
  });

  it("hors développement, garde le lien et la redirection vers l'origine configurée", async () => {
    const { setCookie } = await signIn(`abs-${randomUUID()}@example.test`);
    expect(setCookie).toBeTruthy();
    expect(new URL(sent.at(-1)?.url ?? "").origin).toBe(API);
  });

  it("ne reconnaît comme origine locale que http sur la machine", () => {
    const of = (origin?: string) => localOriginOf(origin ? new Headers({ origin }) : new Headers());
    expect(of("http://localhost:3002")).toBe("http://localhost:3002");
    expect(of("http://127.0.0.1:4000")).toBe("http://127.0.0.1:4000");
    expect(of("http://[::1]:4000")).toBe("http://[::1]:4000");
    expect(of("http://LOCALHOST:3002")).toBe("http://localhost:3002");
    expect(of("http://user@localhost:3002/chemin")).toBe("http://localhost:3002");
    for (const refused of [
      undefined,
      "null",
      "https://localhost:3002",
      "http://localhost.evil.example",
      "http://evil.localhost",
      "http://localhost.",
      "pas une url",
    ]) {
      expect(of(refused)).toBeNull();
    }
    expect(localOriginOf(undefined)).toBeNull();
  });

  it("hors développement, refuse le site local servi sur un autre port", async () => {
    const res = await requestLink(`port-${randomUUID()}@example.test`, {
      origin: "http://localhost:3002",
      callbackURL: "/espace",
    });
    expect(res.status).toBe(403);
  });

  describe("en développement, site local sur un autre port (3000 déjà pris)", () => {
    const links: MagicLinkMessage[] = [];
    const service = () =>
      createAuthService({
        config: {
          env: "development",
          webOrigin: WEB,
          auth: {
            baseUrl: WEB,
            secret: "s".repeat(40),
            google: null,
            trustedProxies: [],
            magicLinkRateMax: 5,
          },
        },
        authDb: pools[1]?.db as ReturnType<typeof createDb>["db"],
        mailer: { ...silentMailer, sendMagicLink: async (m) => void links.push(m) },
      });
    const request = (origin: string, callbackURL = "/espace") =>
      service().handler(
        new Request(`${WEB}/api/auth/sign-in/magic-link`, {
          method: "POST",
          headers: { "content-type": "application/json", origin },
          body: JSON.stringify({ email: `dev-${randomUUID()}@example.test`, callbackURL }),
        }),
        freshIp(),
      );

    it("accepte la demande et envoie un lien vers ce port", async () => {
      const before = links.length;
      const res = await request("http://localhost:3002");
      expect(res.status).toBe(200);
      const url = new URL(links[before]?.url ?? "");
      expect(url.origin).toBe("http://localhost:3002");
      expect(url.pathname).toBe("/api/auth/magic-link/verify");
      expect(url.searchParams.get("token")).toBeTruthy();
    });

    it("après le lien, ramène sur le port du site par une redirection relative", async () => {
      const before = links.length;
      await request("http://localhost:3002");
      const res = await service().handler(new Request(links[before]?.url ?? ""), freshIp());
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/espace");
      expect(res.headers.getSetCookie().some((c) => c.startsWith("studia.session_token="))).toBe(
        true,
      );
    });

    it("ne transforme pas la redirection en lien vers un autre site", async () => {
      const before = links.length;
      expect((await request("http://localhost:3002", "/.//evil.example")).status).toBe(200);
      const res = await service().handler(new Request(links[before]?.url ?? ""), freshIp());
      expect(res.headers.get("location")).toBe(`${WEB}//evil.example`);
    });

    it("garde le lien habituel depuis l'origine configurée", async () => {
      const before = links.length;
      expect((await request(WEB)).status).toBe(200);
      expect(new URL(links[before]?.url ?? "").origin).toBe(WEB);
    });

    it("refuse toujours une origine qui n'est pas locale", async () => {
      expect((await request("https://evil.example")).status).toBe(403);
      expect((await request("https://localhost:3002")).status).toBe(403);
      expect((await request("http://localhost.evil.example:3002")).status).toBe(403);
    });

    it("refuse toujours une redirection vers un site tiers", async () => {
      const res = await request("http://localhost:3002", "https://evil.example/vol");
      expect(res.status).toBe(403);
    });
  });

  it("refuse une redirection vers un site tiers", async () => {
    const res = await requestLink(`redir-${randomUUID()}@example.test`, {
      origin: WEB,
      callbackURL: "https://evil.example/vol",
    });
    expect(res.status).toBe(403);
  });

  it("limite les demandes de lien par IP, sans contournement par en-tête", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await app.request(`${API}/api/auth/sign-in/magic-link`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: WEB,
          // Tentative d'usurpation : ignorée, seule l'IP de la socket compte.
          [CLIENT_IP_HEADER]: `203.0.113.${i}`,
          "x-forwarded-for": `203.0.113.${i}`,
        },
        body: JSON.stringify({ email: `rl-${i}-${randomUUID()}@example.test` }),
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(429);
  });

  it("derrière un proxy, ignore X-Forwarded-For d'un client qui contourne le proxy", async () => {
    const proxied = createAuthService({
      config: {
        env: "test",
        webOrigin: WEB,
        auth: {
          baseUrl: API,
          secret: "s".repeat(40),
          google: null,
          trustedProxies: ["10.0.0.0/8"],
          magicLinkRateMax: 5,
        },
      },
      authDb: pools[1]?.db as ReturnType<typeof createDb>["db"],
      mailer: silentMailer,
    });
    const direct = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await proxied.handler(
        new Request(`${API}/api/auth/sign-in/magic-link`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: WEB,
            "x-forwarded-for": `203.0.113.${i}`,
          },
          body: JSON.stringify({ email: `px-${i}-${randomUUID()}@example.test` }),
        }),
        direct,
      );
      statuses.push(res.status);
    }
    expect(statuses[5]).toBe(429);
  });

  it("déconnecte et invalide la session", async () => {
    const { cookie } = await signIn(`logout-${randomUUID()}@example.test`);
    const out = await app.request(`${API}/api/auth/sign-out`, {
      method: "POST",
      headers: { cookie, origin: WEB },
    });
    expect(out.status).toBe(200);
    const me = await app.request(`${API}/v1/me`, { headers: { cookie } });
    expect(me.status).toBe(401);
  });

  it("refuse la session d'un compte supprimé", async () => {
    const email = `deleted-${randomUUID()}@example.test`;
    const { cookie } = await signIn(email);
    await owner.db.update(users).set({ deletedAt: new Date() }).where(eq(users.email, email));
    const me = await app.request(`${API}/v1/me`, { headers: { cookie } });
    expect(me.status).toBe(401);
  });

  it("refuse un cookie de session forgé", async () => {
    const me = await app.request(`${API}/v1/me`, {
      headers: { cookie: `studia.session_token=${randomUUID()}.forged` },
    });
    expect(me.status).toBe(401);
  });
});
