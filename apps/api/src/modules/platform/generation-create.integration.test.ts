import { randomUUID } from "node:crypto";
import { createDb, creditLedger, eq, generations, sql, users } from "@studia/db";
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
    ["un type pas encore proposé", { type: "quiz", input: "x" }],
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
});
