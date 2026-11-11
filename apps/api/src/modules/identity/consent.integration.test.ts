import { randomUUID } from "node:crypto";
import { createDb, documents, eq, guardianConsents, users, withUser } from "@studia/db";
import { createTestDatabase, type TestDatabase } from "@studia/db/testing";
import { GuardianConsentStatus, MeResponse } from "@studia/schemas";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { requireFullAccess } from "./access.ts";
import { createAuthService, type AuthService } from "./auth.ts";
import { createConsentService } from "./consent.ts";
import type { GuardianConsentMessage, MagicLinkMessage, Mailer } from "./mailer.ts";
import { requireSession, type AuthedEnv } from "./session.ts";

try {
  process.loadEnvFile(new URL("../../../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

const WEB = "http://localhost:3000";
const API = "http://localhost:3001";
const json = { "content-type": "application/json", origin: WEB };

describe.skipIf(!baseUrl)("âge et consentement parental (STU-012)", () => {
  let testDb: TestDatabase;
  let pools: Array<ReturnType<typeof createDb>> = [];
  let owner: ReturnType<typeof createDb>;
  let apiDb: ReturnType<typeof createDb>["db"];
  let auth: AuthService;
  let app: ReturnType<typeof createApp>;
  let study: Hono<AuthedEnv>;
  const links: MagicLinkMessage[] = [];
  const guardianMails: GuardianConsentMessage[] = [];
  let ip = "198.51.100.1";

  const mailer: Mailer = {
    sendMagicLink: async (m) => void links.push(m),
    sendGuardianConsentRequest: async (m) => void guardianMails.push(m),
  };

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 1 });
    const authPool = createDb(testDb.urlAs("studia_auth"), { max: 2 });
    const apiPool = createDb(testDb.urlAs("studia_api"), { max: 2 });
    pools = [owner, authPool, apiPool];
    apiDb = apiPool.db;

    auth = createAuthService({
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
      mailer,
    });
    const consent = createConsentService({ authDb: authPool.db, mailer, webOrigin: WEB });
    app = createApp({ webOrigin: WEB, auth, apiDb, consent, clientIp: () => ip });

    // Route d'étude factice : ce que feront dépôt et historique.
    study = new Hono<AuthedEnv>();
    study.use(requireSession(auth), requireFullAccess(apiDb));
    study.get("/", (c) => c.json({ ok: true }));
  }, 60_000);

  afterAll(async () => {
    for (const p of pools) await p.close();
    await testDb?.drop();
  });

  // Une IP distincte par test (compteur, pas de tirage au hasard qui pourrait se répéter) :
  // les compteurs de limitation d'un test ne débordent pas sur le suivant.
  let nextIp = 0;
  beforeEach(() => {
    ip = `198.51.100.${++nextIp}`;
  });

  async function signIn(email = `eleve-${randomUUID()}@example.test`) {
    const before = links.length;
    await app.request(`${API}/api/auth/sign-in/magic-link`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ email, callbackURL: `${WEB}/app` }),
    });
    const link = links[before];
    if (!link) throw new Error("aucun lien envoyé");
    const verify = await app.request(link.url, { redirect: "manual" });
    const set = verify.headers.getSetCookie().find((c) => c.startsWith("studia.session_token="));
    if (!set) throw new Error("pas de cookie de session");
    return { email, cookie: set.split(";")[0] as string };
  }

  const me = async (cookie: string) =>
    MeResponse.parse(await (await app.request(`${API}/v1/me`, { headers: { cookie } })).json());

  const post = (path: string, body: unknown, cookie?: string) =>
    app.request(`${API}${path}`, {
      method: "POST",
      headers: cookie ? { ...json, cookie } : json,
      body: JSON.stringify(body),
    });

  const studyStatus = async (cookie: string) =>
    (await study.request(`${API}/`, { headers: { cookie } })).status;

  /** Demande un consentement et renvoie le jeton extrait du lien envoyé au tuteur. */
  async function requestConsent(
    cookie: string,
    guardianEmail = `tuteur-${randomUUID()}@example.test`,
  ) {
    const before = guardianMails.length;
    const res = await post("/v1/me/guardian-consent", { guardianEmail }, cookie);
    expect(res.status).toBe(202);
    const mail = guardianMails[before];
    if (!mail) throw new Error("aucun email au tuteur");
    expect(mail.to).toBe(guardianEmail);
    const url = new URL(mail.url);
    expect(url.origin + url.pathname).toBe(`${WEB}/consentement-parental`);
    expect(url.search).toBe(""); // jeton dans le fragment, jamais dans la requête
    return new URLSearchParams(url.hash.slice(1)).get("token") as string;
  }

  it("parcours complet d'un moins de 15 ans : déclaration, mode restreint, consentement, accès", async () => {
    const { email, cookie } = await signIn();
    expect(await me(cookie)).toMatchObject({ access: "onboarding", ageBand: null });
    expect(await studyStatus(cookie)).toBe(403);

    const declared = await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    expect(declared.status).toBe(200);
    expect(MeResponse.parse(await declared.json())).toMatchObject({
      ageBand: "u15",
      access: "restricted",
      guardianConsent: "missing",
    });
    const blocked = await study.request(`${API}/`, { headers: { cookie } });
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toEqual({ error: "guardian_consent_required" });

    const token = await requestConsent(cookie);
    expect((await me(cookie)).guardianConsent).toBe("pending");

    const lookup = GuardianConsentStatus.parse(
      await (await post("/v1/guardian-consents/lookup", { token })).json(),
    );
    expect(lookup.status).toBe("pending");
    expect(lookup.studentEmail).toBe(`${email[0]}***@example.test`);
    expect(await studyStatus(cookie)).toBe(403); // ouvrir le lien ne suffit pas

    const confirmed = await post("/v1/guardian-consents/confirm", { token });
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({ status: "granted" });

    expect(await me(cookie)).toMatchObject({ access: "full", guardianConsent: "granted" });
    expect(await studyStatus(cookie)).toBe(200);

    // La base est d'accord : le dépôt d'un document passe désormais la RLS.
    const [user] = await owner.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    await withUser(apiDb, user?.id as string, (tx) =>
      tx.insert(documents).values({ ownerId: user?.id as string, kind: "pdf", title: "Cours" }),
    );

    // Preuve conservée : horodatage + empreinte, pas de rejeu possible.
    const [proof] = await owner.db
      .select()
      .from(guardianConsents)
      .where(eq(guardianConsents.userId, user?.id as string));
    expect(proof?.grantedAt).toBeInstanceOf(Date);
    expect(proof?.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(proof?.tokenHash).not.toBe(token); // jamais le jeton en clair
  });

  it("donne l'accès complet dès la déclaration à partir de 15 ans", async () => {
    const { cookie } = await signIn();
    const res = await post("/v1/me/age", { birthYear: 2009, birthMonth: 1 }, cookie);
    expect(MeResponse.parse(await res.json())).toMatchObject({
      ageBand: "15_17",
      access: "full",
      guardianConsent: "not_required",
    });
    expect(await studyStatus(cookie)).toBe(200);
    const consent = await post(
      "/v1/me/guardian-consent",
      { guardianEmail: "t@example.test" },
      cookie,
    );
    expect(consent.status).toBe(409);
    expect(await consent.json()).toEqual({ error: "consent_not_required" });
  });

  it("n'accepte qu'une déclaration d'âge valide, une seule fois", async () => {
    const { cookie } = await signIn();
    expect((await post("/v1/me/age", { birthYear: 2099, birthMonth: 1 }, cookie)).status).toBe(422);
    expect((await post("/v1/me/age", { birthYear: 2014, birthMonth: 13 }, cookie)).status).toBe(
      400,
    );
    expect((await post("/v1/me/age", { birthYear: "2014" }, cookie)).status).toBe(400);
    expect((await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie)).status).toBe(200);
    const again = await post("/v1/me/age", { birthYear: 1990, birthMonth: 3 }, cookie);
    expect(again.status).toBe(409);
    expect((await me(cookie)).ageBand).toBe("u15");
  });

  it("exige une session pour déclarer son âge ou demander un consentement", async () => {
    expect((await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 })).status).toBe(401);
    expect(
      (await post("/v1/me/guardian-consent", { guardianEmail: "t@example.test" })).status,
    ).toBe(401);
  });

  it("refuse que l'élève soit son propre tuteur", async () => {
    const { email, cookie } = await signIn();
    await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    const res = await post(
      "/v1/me/guardian-consent",
      { guardianEmail: email.toUpperCase() },
      cookie,
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "guardian_is_student" });
  });

  it("invalide l'ancienne demande à chaque renvoi et limite à 3 demandes par jour", async () => {
    const { cookie } = await signIn();
    await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    const first = await requestConsent(cookie);
    const second = await requestConsent(cookie);
    expect((await post("/v1/guardian-consents/lookup", { token: first })).status).toBe(404);
    expect((await post("/v1/guardian-consents/lookup", { token: second })).status).toBe(200);
    await requestConsent(cookie);
    const fourth = await post(
      "/v1/me/guardian-consent",
      { guardianEmail: "t@example.test" },
      cookie,
    );
    expect(fourth.status).toBe(429);
  });

  it("refuse un jeton inconnu, malformé ou expiré", async () => {
    const unknown = "A".repeat(43);
    expect((await post("/v1/guardian-consents/confirm", { token: unknown })).status).toBe(404);
    expect((await post("/v1/guardian-consents/confirm", { token: "court" })).status).toBe(404);

    const { cookie } = await signIn();
    await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    const token = await requestConsent(cookie);
    await owner.db
      .update(guardianConsents)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(guardianConsents.guardianEmail, guardianMails.at(-1)?.to as string));
    expect((await post("/v1/guardian-consents/confirm", { token })).status).toBe(404);
    expect((await me(cookie)).access).toBe("restricted");
  });

  it("répond « granted » à une seconde confirmation sans réécrire la preuve", async () => {
    const { cookie } = await signIn();
    await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    const token = await requestConsent(cookie);
    await post("/v1/guardian-consents/confirm", { token });
    const again = await post("/v1/guardian-consents/confirm", { token });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ status: "granted" });
    const retry = await post(
      "/v1/me/guardian-consent",
      { guardianEmail: "x@example.test" },
      cookie,
    );
    expect(retry.status).toBe(409);
    expect(await retry.json()).toEqual({ error: "consent_already_granted" });
  });

  it("sous requêtes simultanées, ne laisse qu'un jeton valide et respecte le quota", async () => {
    const { email, cookie } = await signIn();
    await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    const statuses = await Promise.all(
      Array.from({ length: 6 }, async (_, i) => {
        const res = await post(
          "/v1/me/guardian-consent",
          { guardianEmail: `p${i}-${randomUUID()}@example.test` },
          cookie,
        );
        return res.status;
      }),
    );
    expect(statuses.filter((s) => s === 202)).toHaveLength(3);
    const [user] = await owner.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    const rows = await owner.db
      .select({ tokenHash: guardianConsents.tokenHash, expiresAt: guardianConsents.expiresAt })
      .from(guardianConsents)
      .where(eq(guardianConsents.userId, user?.id as string));
    expect(rows).toHaveLength(3);
    const valid = rows.filter((r) => r.tokenHash && (r.expiresAt?.getTime() ?? 0) > Date.now());
    expect(valid).toHaveLength(1);
  });

  it("plafonne les demandes reçues par une même adresse, tous élèves confondus", async () => {
    const victim = `victime-${randomUUID()}@example.test`;
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      const { cookie } = await signIn();
      await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
      codes.push((await post("/v1/me/guardian-consent", { guardianEmail: victim }, cookie)).status);
    }
    expect(codes).toEqual([202, 202, 202, 429]);
  });

  it("reconnaît la boîte de l'élève derrière une sous-adresse", async () => {
    const { email, cookie } = await signIn();
    await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    const alias = email.replace("@", "+parent@");
    const res = await post("/v1/me/guardian-consent", { guardianEmail: alias }, cookie);
    expect(res.status).toBe(422);
  });

  it("permet de renvoyer une demande après expiration naturelle de la précédente", async () => {
    const { cookie } = await signIn();
    await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    await requestConsent(cookie);
    await owner.db
      .update(guardianConsents)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(guardianConsents.guardianEmail, guardianMails.at(-1)?.to as string));
    expect((await me(cookie)).guardianConsent).toBe("missing");
    const token = await requestConsent(cookie);
    expect((await post("/v1/guardian-consents/lookup", { token })).status).toBe(200);
  });

  it("limite les appels aux routes publiques du tuteur par IP", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      statuses.push((await post("/v1/guardian-consents/lookup", { token: "B".repeat(43) })).status);
    }
    expect(statuses.slice(0, 30).every((s) => s === 404)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it("repasse en mode restreint si le consentement est retiré", async () => {
    const { email, cookie } = await signIn();
    await post("/v1/me/age", { birthYear: 2014, birthMonth: 3 }, cookie);
    const token = await requestConsent(cookie);
    await post("/v1/guardian-consents/confirm", { token });
    expect((await me(cookie)).access).toBe("full");

    const [user] = await owner.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    await owner.db
      .update(guardianConsents)
      .set({ revokedAt: new Date() })
      .where(eq(guardianConsents.userId, user?.id as string));
    expect(await me(cookie)).toMatchObject({ access: "restricted", guardianConsent: "missing" });
    expect(await studyStatus(cookie)).toBe(403);
  });
});
