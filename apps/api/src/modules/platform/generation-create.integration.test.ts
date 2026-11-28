import { randomUUID } from "node:crypto";
import { createDb, creditLedger, documents, eq, generations, sql, users } from "@studia/db";
import { createTestDatabase, type TestDatabase } from "@studia/db/testing";
import { ApiError, CreateGenerationResponse } from "@studia/schemas";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthService } from "../identity/auth.ts";
import { generationCreateRoutes } from "./generation-create.ts";

try {
  process.loadEnvFile(new URL("../../../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("POST /v1/generations (STU-023)", () => {
  let testDb: TestDatabase;
  let owner: ReturnType<typeof createDb>;
  let apiPool: ReturnType<typeof createDb>;
  let app: Hono;
  let enqueued: string[];
  let queueDown: boolean;

  // Session factice : l'identité vient d'un en-tête de test. Base et RLS sont réelles.
  const auth: AuthService = {
    handler: async () => new Response(null, { status: 404 }),
    getSession: async (headers) => {
      const userId = headers.get("x-test-user");
      return userId ? { userId, headers: null } : null;
    },
  };

  async function newUser(values: Partial<typeof users.$inferInsert> = {}) {
    const id = randomUUID();
    await owner.db
      .insert(users)
      .values({ id, email: `${id}@example.test`, ageBand: "adult", ...values });
    return id;
  }

  const balance = async (userId: string) => {
    const [row] = await owner.db
      .select({ total: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
      .from(creditLedger)
      .where(eq(creditLedger.userId, userId));
    return row?.total ?? 0;
  };

  const post = (userId: string | null, body: unknown) =>
    app.request("/v1/generations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(userId ? { "x-test-user": userId } : {}),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  const errorOf = async (res: Response) => ApiError.parse(await res.json()).error;

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 1 });
    apiPool = createDb(testDb.urlAs("studia_api"), { max: 2 });
  }, 60_000);

  beforeEach(() => {
    enqueued = [];
    queueDown = false;
    app = new Hono().route(
      "/v1/generations",
      generationCreateRoutes({
        auth,
        apiDb: apiPool.db,
        queue: {
          enqueue: async (id) => {
            if (queueDown) throw new Error("Redis indisponible");
            enqueued.push(id);
          },
        },
      }),
    );
  });

  afterAll(async () => {
    await owner?.close();
    await apiPool?.close();
    await testDb?.drop();
  });

  it("crée la génération, réserve un crédit, met le job en file et donne l'URL du flux", async () => {
    const user = await newUser();

    const res = await post(user, { type: "solution", input: "  Résous 3x + 5 = 20  " });

    expect(res.status).toBe(202);
    const body = CreateGenerationResponse.parse(await res.json());
    expect(body.streamUrl).toBe(`/v1/generations/${body.generationId}/stream`);
    expect(enqueued).toEqual([body.generationId]);
    const [row] = await owner.db
      .select()
      .from(generations)
      .where(eq(generations.id, body.generationId));
    expect(row).toMatchObject({ userId: user, status: "queued", input: "Résous 3x + 5 = 20" });
    expect(await balance(user)).toBe(29);
  });

  it("exige une session", async () => {
    const res = await post(null, { type: "solution", input: "x" });

    expect(res.status).toBe(401);
    expect(enqueued).toEqual([]);
  });

  it.each([
    ["un corps illisible", "{pas du json"],
    ["un énoncé vide", { type: "solution", input: "   " }],
    ["un énoncé trop long", { type: "solution", input: "x".repeat(4001) }],
    ["un énoncé avec un octet nul", { type: "solution", input: "a\u0000b" }],
    ["un type pas encore proposé", { type: "notes", input: "x" }],
    ["un quiz sans document", { type: "quiz", input: "x" }],
    ["un quiz sur un identifiant mal formé", { type: "quiz", documentId: "pas-un-id" }],
    ["un champ manquant", { input: "x" }],
  ])("refuse %s sans rien créer", async (_name, body) => {
    const user = await newUser();

    const res = await post(user, body);

    expect(res.status).toBe(422);
    expect(await errorOf(res)).toBe("invalid_input");
    expect(await balance(user)).toBe(0);
    expect(enqueued).toEqual([]);
  });

  it("refuse tant que l'accès n'est pas complet", async () => {
    const res = await post(await newUser({ ageBand: null }), { type: "solution", input: "x" });

    expect(res.status).toBe(403);
    expect(await errorOf(res)).toBe("access_required");
  });

  it("répond 402 sans crédit", async () => {
    const user = await newUser();
    await post(user, { type: "solution", input: "x" });
    await owner.db.insert(creditLedger).values({
      userId: user,
      delta: -(await balance(user)),
      reason: "adjustment",
      idempotencyKey: `test:${randomUUID()}`,
    });
    enqueued = [];

    const res = await post(user, { type: "solution", input: "x" });

    expect(res.status).toBe(402);
    expect(await errorOf(res)).toBe("insufficient_credits");
    expect(enqueued).toEqual([]);
  });

  it("répond 429 au-delà de trois générations en cours", async () => {
    const user = await newUser();
    for (let i = 0; i < 3; i++) await post(user, { type: "solution", input: "x" });

    const res = await post(user, { type: "solution", input: "x" });

    expect(res.status).toBe(429);
    expect(await errorOf(res)).toBe("too_many_active");
  });

  it("clôt la génération et rend le crédit si la mise en file échoue", async () => {
    const user = await newUser();
    queueDown = true;

    const res = await post(user, { type: "solution", input: "x" });

    expect(res.status).toBe(503);
    expect(await errorOf(res)).toBe("queue_unavailable");
    const rows = await owner.db.select().from(generations).where(eq(generations.userId, user));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "failed", error: "enqueue_failed" });
    expect(await balance(user)).toBe(30);
  });

  describe("limite de débit par compte (STU-086)", () => {
    /** Limiteur en mémoire, à la place de la table partagée. */
    function limited() {
      const hits = new Map<string, number>();
      return new Hono().route(
        "/v1/generations",
        generationCreateRoutes({
          auth,
          apiDb: apiPool.db,
          queue: { enqueue: async () => {} },
          rateLimit: async (key, rule) => {
            const count = (hits.get(key) ?? 0) + 1;
            hits.set(key, count);
            return count <= rule.max;
          },
        }),
      );
    }
    const send = (target: Hono, userId: string, path = "/v1/generations", body: unknown = {}) =>
      target.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": userId },
        body: JSON.stringify(body),
      });

    it("répond 429 après dix créations dans la minute, sans toucher aux crédits", async () => {
      const user = await newUser();
      const target = limited();
      // Demandes invalides : elles comptent dans le débit sans rien créer.
      for (let i = 0; i < 10; i++) expect((await send(target, user)).status).toBe(422);

      const res = await send(target, user, "/v1/generations", { type: "solution", input: "x" });

      expect(res.status).toBe(429);
      expect(await errorOf(res)).toBe("rate_limited");
      expect(await balance(user)).toBe(0);
    });

    it("compte chaque élève séparément, et les messages au tuteur à part", async () => {
      const busy = await newUser();
      const other = await newUser();
      const target = limited();
      for (let i = 0; i < 11; i++) await send(target, busy);

      expect((await send(target, other)).status).toBe(422);
      const reply = await send(target, busy, `/v1/generations/${randomUUID()}/replies`, {
        input: "x",
      });
      expect(reply.status).toBe(404);
    });
  });

  describe("exercice guidé par le tuteur (STU-024)", () => {
    const reply = (userId: string | null, conversationId: string, body: unknown) =>
      app.request(`/v1/generations/${conversationId}/replies`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(userId ? { "x-test-user": userId } : {}),
        },
        body: JSON.stringify(body),
      });

    /** Lance un exercice guidé et fait aboutir son premier tour, comme le ferait le worker. */
    async function conversation(userId: string, exam = false) {
      const res = await post(userId, { type: "tutor", input: "Résous 3x + 5 = 20", exam });
      expect(res.status).toBe(202);
      const { generationId } = CreateGenerationResponse.parse(await res.json());
      await owner.db
        .update(generations)
        .set({ status: "succeeded", output: { reply: "Par quoi commences-tu ?", solved: false } })
        .where(eq(generations.id, generationId));
      return generationId;
    }

    it("lance un exercice guidé, en mode examen si demandé", async () => {
      const user = await newUser();

      const id = await conversation(user, true);

      const [row] = await owner.db.select().from(generations).where(eq(generations.id, id));
      expect(row).toMatchObject({ type: "tutor", examMode: true, conversationId: null });
      expect(await balance(user)).toBe(29);
    });

    it("ignore le mode examen pour une solution", async () => {
      const user = await newUser();

      const res = await post(user, { type: "solution", input: "x", exam: true });

      // Champ inconnu du schéma « solution » : ignoré, la solution est lancée sans mode examen.
      expect(res.status).toBe(202);
      const { generationId } = CreateGenerationResponse.parse(await res.json());
      const [row] = await owner.db
        .select()
        .from(generations)
        .where(eq(generations.id, generationId));
      expect(row?.examMode).toBe(false);
    });

    it("accepte un message : nouvelle génération en file, sans crédit", async () => {
      const user = await newUser();
      const root = await conversation(user, true);
      enqueued = [];

      const res = await reply(user, root, { input: "  J'enlève 5 des deux côtés  " });

      expect(res.status).toBe(202);
      const body = CreateGenerationResponse.parse(await res.json());
      expect(body.streamUrl).toBe(`/v1/generations/${body.generationId}/stream`);
      expect(enqueued).toEqual([body.generationId]);
      const [row] = await owner.db
        .select()
        .from(generations)
        .where(eq(generations.id, body.generationId));
      expect(row).toMatchObject({
        userId: user,
        type: "tutor",
        status: "queued",
        input: "J'enlève 5 des deux côtés",
        conversationId: root,
        examMode: true,
      });
      expect(await balance(user)).toBe(29);
    });

    it("exige une session", async () => {
      const root = await conversation(await newUser());
      expect((await reply(null, root, { input: "x" })).status).toBe(401);
    });

    it("répond 404 pour l'exercice d'un autre, un inconnu ou un identifiant mal formé", async () => {
      const root = await conversation(await newUser());
      const other = await newUser();

      for (const id of [root, randomUUID(), "pas-un-uuid"]) {
        const res = await reply(other, id, { input: "x" });
        expect(res.status).toBe(404);
        expect(await errorOf(res)).toBe("conversation_not_found");
      }
    });

    it("répond 422 pour un message vide ou trop long", async () => {
      const user = await newUser();
      const root = await conversation(user);

      for (const input of ["   ", "x".repeat(2001), 12]) {
        const res = await reply(user, root, { input });
        expect(res.status).toBe(422);
        expect(await errorOf(res)).toBe("invalid_input");
      }
    });

    it("répond 429 tant que le tuteur n'a pas répondu au message précédent", async () => {
      const user = await newUser();
      const root = await conversation(user);
      await reply(user, root, { input: "x" });

      const res = await reply(user, root, { input: "y" });

      expect(res.status).toBe(429);
      expect(await errorOf(res)).toBe("too_many_active");
    });

    it("clôt le message si la mise en file échoue, sans toucher au crédit", async () => {
      const user = await newUser();
      const root = await conversation(user);
      queueDown = true;

      const res = await reply(user, root, { input: "x" });

      expect(res.status).toBe(503);
      const rows = await owner.db
        .select()
        .from(generations)
        .where(eq(generations.conversationId, root));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "failed", error: "enqueue_failed" });
      expect(await balance(user)).toBe(29);
    });
  });
  describe("quiz tiré d'un cours (STU-030)", () => {
    async function course(ownerId: string, status: "ready" | "processing" = "ready") {
      const id = randomUUID();
      await owner.db.insert(documents).values({
        id,
        ownerId,
        kind: "image",
        title: "Cours",
        mime: "image/jpeg",
        bytes: 1000,
        storageKey: `documents/${ownerId}/${id}`,
        status,
      });
      return id;
    }

    it("crée le quiz sur un cours lu, réserve un crédit et met le job en file", async () => {
      const user = await newUser();
      const documentId = await course(user);
      const res = await post(user, { type: "quiz", documentId });

      expect(res.status).toBe(202);
      const { generationId } = CreateGenerationResponse.parse(await res.json());
      expect(enqueued).toEqual([generationId]);
      const [row] = await owner.db
        .select()
        .from(generations)
        .where(eq(generations.id, generationId));
      expect(row).toMatchObject({ type: "quiz", documentId, input: null, status: "queued" });
      const reserved = await owner.db
        .select({ delta: creditLedger.delta, reason: creditLedger.reason })
        .from(creditLedger)
        .where(eq(creditLedger.generationId, generationId));
      expect(reserved).toEqual([{ delta: -1, reason: "reservation" }]);
    });

    it("répond 404 pour un cours inconnu, pas encore lu ou à quelqu'un d'autre, sans crédit", async () => {
      const user = await newUser();
      const other = await newUser();
      for (const documentId of [
        randomUUID(),
        await course(user, "processing"),
        await course(other),
      ]) {
        const res = await post(user, { type: "quiz", documentId });
        expect(res.status).toBe(404);
        expect(await errorOf(res)).toBe("document_not_ready");
      }
      expect(enqueued).toEqual([]);
      expect(await balance(user)).toBe(0);
    });

    it("crée une fiche de révision sur un cours lu, aux mêmes conditions (STU-027)", async () => {
      const user = await newUser();
      const documentId = await course(user);
      const res = await post(user, { type: "notes", documentId, locale: "fr" });
      expect(res.status).toBe(202);
      const { generationId } = CreateGenerationResponse.parse(await res.json());
      expect(enqueued).toEqual([generationId]);
      const [row] = await owner.db
        .select()
        .from(generations)
        .where(eq(generations.id, generationId));
      expect(row).toMatchObject({ type: "notes", documentId, input: null });

      const other = await newUser();
      const refused = await post(user, { type: "notes", documentId: await course(other) });
      expect(refused.status).toBe(404);
      // Une fiche part d'un document, jamais d'un énoncé.
      expect((await post(user, { type: "notes", input: "x" })).status).toBe(422);
    });
  });
});
