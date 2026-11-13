import { randomUUID } from "node:crypto";
import { createDb, eq, generations, sql, users } from "@studia/db";
import { createTestDatabase, type TestDatabase } from "@studia/db/testing";
import { ExerciseDetail, ExerciseList } from "@studia/schemas";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthService } from "../identity/auth.ts";
import { generationHistoryRoutes } from "./generation-history.ts";

try {
  process.loadEnvFile(new URL("../../../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("historique des exercices (STU-086)", () => {
  let testDb: TestDatabase;
  let owner: ReturnType<typeof createDb>;
  let apiPool: ReturnType<typeof createDb>;
  let app: Hono;

  // Session factice : l'identité vient d'un en-tête de test. Base et RLS sont réelles.
  const auth: AuthService = {
    handler: async () => new Response(null, { status: 404 }),
    getSession: async (headers) => {
      const userId = headers.get("x-test-user");
      return userId ? { userId, headers: null } : null;
    },
  };

  async function newUser() {
    const id = randomUUID();
    await owner.db.insert(users).values({ id, email: `${id}@example.test`, ageBand: "adult" });
    return id;
  }

  /** Insère une génération comme l'auraient laissée l'API et le worker. */
  async function insert(userId: string, values: Partial<typeof generations.$inferInsert>) {
    const [row] = await owner.db
      .insert(generations)
      .values({ userId, type: "solution", model: "m", input: "Résous 3x + 5 = 20", ...values })
      .returning({ id: generations.id });
    return row?.id as string;
  }

  const get = (userId: string | null, path = "") =>
    app.request(`/v1/generations${path}`, {
      headers: userId ? { "x-test-user": userId } : {},
    });

  const solution = {
    steps: [{ explanation: "On isole x", work: "$3x = 15$" }],
    finalAnswer: "$x = 5$",
  };

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 1 });
    apiPool = createDb(testDb.urlAs("studia_api"), { max: 2 });
    app = new Hono().route("/v1/generations", generationHistoryRoutes({ auth, apiDb: apiPool.db }));
  }, 60_000);

  afterAll(async () => {
    await owner?.close();
    await apiPool?.close();
    await testDb?.drop();
  });

  it("exige une session", async () => {
    expect((await get(null)).status).toBe(401);
    expect((await get(null, `/${randomUUID()}`)).status).toBe(401);
  });

  it("liste les exercices de l'élève, du plus récent au plus ancien, sans les messages", async () => {
    const user = await newUser();
    const other = await newUser();
    const old = await insert(user, {
      status: "succeeded",
      createdAt: new Date(Date.now() - 60_000),
    });
    const guided = await insert(user, {
      type: "tutor",
      examMode: true,
      status: "succeeded",
      input: "x".repeat(300),
    });
    await insert(user, { type: "tutor", conversationId: guided, input: "un message" });
    await insert(other, {});

    const res = await get(user);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { exercises } = ExerciseList.parse(await res.json());
    expect(exercises.map((e) => e.id)).toEqual([guided, old]);
    expect(exercises[0]).toMatchObject({ type: "tutor", exam: true, status: "succeeded" });
    expect(exercises[0]?.excerpt).toHaveLength(140);
  });

  it("rend une solution terminée", async () => {
    const user = await newUser();
    const id = await insert(user, { status: "succeeded", output: solution });

    const res = await get(user, `/${id}`);

    expect(res.status).toBe(200);
    expect(ExerciseDetail.parse(await res.json())).toMatchObject({
      id,
      type: "solution",
      input: "Résous 3x + 5 = 20",
      solution,
      turns: [],
      pending: null,
      error: null,
    });
  });

  it("rend un exercice guidé avec ses tours aboutis, et la réponse encore en cours", async () => {
    const user = await newUser();
    const at = (seconds: number) => new Date(Date.now() - seconds * 1000);
    const root = await insert(user, {
      type: "tutor",
      status: "succeeded",
      output: { reply: "Par quoi commences-tu ?", solved: false },
      createdAt: at(40),
    });
    await insert(user, {
      type: "tutor",
      conversationId: root,
      input: "raté",
      status: "failed",
      createdAt: at(30),
    });
    await insert(user, {
      type: "tutor",
      conversationId: root,
      input: "3x = 15",
      status: "succeeded",
      output: { reply: "Oui. Et ensuite ?", solved: false },
      createdAt: at(20),
    });
    const running = await insert(user, {
      type: "tutor",
      conversationId: root,
      input: "x = 5",
      status: "running",
      createdAt: at(5),
    });

    const detail = ExerciseDetail.parse(await (await get(user, `/${root}`)).json());

    expect(detail.turns).toEqual([
      { input: "", reply: "Par quoi commences-tu ?", solved: false },
      { input: "3x = 15", reply: "Oui. Et ensuite ?", solved: false },
    ]);
    expect(detail.pending).toEqual({
      generationId: running,
      streamUrl: `/v1/generations/${running}/stream`,
    });
  });

  it("ne tient pas pour en cours une génération bloquée depuis longtemps", async () => {
    const user = await newUser();
    const id = await insert(user, { status: "running" });
    await owner.db
      .update(generations)
      .set({ createdAt: sql`now() - interval '20 minutes'` })
      .where(eq(generations.id, id));

    const detail = ExerciseDetail.parse(await (await get(user, `/${id}`)).json());

    expect(detail.pending).toBeNull();
  });

  it("donne le code d'échec, jamais la trace de modération", async () => {
    const user = await newUser();
    const id = await insert(user, {
      status: "failed",
      error: "distress",
      moderationFlags: ["distress"],
    });

    const res = await get(user, `/${id}`);
    const text = await res.clone().text();

    expect(ExerciseDetail.parse(await res.json())).toMatchObject({ error: "distress" });
    expect(text).not.toContain("moderation");
    expect(text).not.toContain("cost");
  });

  it("répond 404 pour l'exercice d'un autre, un inconnu, un message ou un identifiant mal formé", async () => {
    const user = await newUser();
    const other = await newUser();
    const root = await insert(other, { type: "tutor", status: "succeeded" });
    const mine = await insert(user, { type: "tutor", status: "succeeded" });
    const message = await insert(user, { type: "tutor", conversationId: mine, input: "x" });

    for (const id of [root, randomUUID(), message, "pas-un-uuid"]) {
      expect((await get(user, `/${id}`)).status).toBe(404);
    }
  });
});
