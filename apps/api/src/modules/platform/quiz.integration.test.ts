import { randomUUID } from "node:crypto";
import { createDb, documents, eq, generations, sql, users } from "@studia/db";
import { createTestDatabase, type TestDatabase } from "@studia/db/testing";
import { NotesDetail, QuizDetail } from "@studia/schemas";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthService } from "../identity/auth.ts";
import { notesRoutes, quizRoutes } from "./course-artifacts.ts";

try {
  process.loadEnvFile(new URL("../../../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

const QUIZ = {
  questions: [1, 2, 3].map((n) => ({
    kind: "true_false",
    prompt: `Affirmation ${n}`,
    answer: n % 2 === 0,
    explanation: "C\u2019est dans ton cours.",
    source: { page: 0, quote: "une phrase entière du cours" },
  })),
};

describe.skipIf(!baseUrl)("GET /v1/quizzes/:id (STU-030) et /v1/notes/:id (STU-027)", () => {
  let testDb: TestDatabase;
  let owner: ReturnType<typeof createDb>;
  let apiPool: ReturnType<typeof createDb>;
  let app: Hono;
  let allowed = true;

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

  async function course(ownerId: string) {
    const id = randomUUID();
    await owner.db.insert(documents).values({
      id,
      ownerId,
      kind: "image",
      title: "Cours de maths",
      mime: "image/jpeg",
      bytes: 1000,
      storageKey: `documents/${ownerId}/${id}`,
      status: "ready",
    });
    return id;
  }

  /** Génération telle que l\u2019auraient laissée l\u2019API et le worker. */
  async function insert(userId: string, values: Partial<typeof generations.$inferInsert> = {}) {
    const [row] = await owner.db
      .insert(generations)
      .values({ userId, type: "quiz", model: "m", ...values })
      .returning({ id: generations.id });
    return row?.id as string;
  }

  const get = (userId: string | null, id: string) =>
    app.request(`/v1/quizzes/${id}`, { headers: userId ? { "x-test-user": userId } : {} });
  const detail = async (userId: string, id: string) => {
    const res = await get(userId, id);
    expect(res.status).toBe(200);
    return { res, body: QuizDetail.parse(await res.json()) };
  };

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 1 });
    apiPool = createDb(testDb.urlAs("studia_api"), { max: 2 });
    const deps = { auth, apiDb: apiPool.db, rateLimit: async () => allowed };
    app = new Hono().route("/v1/quizzes", quizRoutes(deps)).route("/v1/notes", notesRoutes(deps));
  }, 60_000);

  afterAll(async () => {
    await owner?.close();
    await apiPool?.close();
    await testDb?.drop();
  });

  it("limite le débit des lectures, par compte", async () => {
    const user = await newUser();
    allowed = false;
    const res = await get(user, randomUUID());
    allowed = true;
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
  });

  it("exige une session", async () => {
    expect((await get(null, randomUUID())).status).toBe(401);
  });

  it("rend le quiz prêt avec son cours, sans coût ni modèle ni trace de modération", async () => {
    const user = await newUser();
    const documentId = await course(user);
    const id = await insert(user, {
      documentId,
      status: "succeeded",
      output: QUIZ,
      costMicroEur: 1234,
      moderationFlags: ["moderation_unavailable"],
    });

    const res = await get(user, id);
    const text = await res.text();
    const body = QuizDetail.parse(JSON.parse(text));

    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      id,
      status: "succeeded",
      document: { id: documentId, title: "Cours de maths" },
      error: null,
    });
    expect(body.quiz?.questions).toHaveLength(3);
    expect(text).not.toMatch(/cost|model|moderation|1234/i);
  });

  it("rend un quiz en cours sans questions, puis un échec avec son code", async () => {
    const user = await newUser();
    const running = await insert(user, { status: "running" });
    expect((await detail(user, running)).body).toMatchObject({
      status: "running",
      quiz: null,
      error: null,
      document: null,
    });

    const failed = await insert(user, { status: "failed", error: "moderated" });
    expect((await detail(user, failed)).body).toMatchObject({
      status: "failed",
      quiz: null,
      error: "moderated",
    });
  });

  it("présente comme un échec un quiz resté en attente ou enregistré sous une forme illisible", async () => {
    const user = await newUser();
    const stale = await insert(user, {
      status: "running",
      createdAt: sql`now() - interval \u002716 minutes\u0027` as unknown as Date,
    });
    expect((await detail(user, stale)).body).toMatchObject({ status: "failed", error: "timeout" });

    const broken = await insert(user, { status: "succeeded", output: { questions: [] } });
    expect((await detail(user, broken)).body).toMatchObject({
      status: "failed",
      error: "invalid_output",
      quiz: null,
    });
  });

  it("garde le quiz lisible quand le cours a été supprimé", async () => {
    const user = await newUser();
    const documentId = await course(user);
    const id = await insert(user, { documentId, status: "succeeded", output: QUIZ });
    await owner.db.delete(documents).where(eq(documents.id, documentId));

    const { body } = await detail(user, id);
    expect(body.document).toBeNull();
    expect(body.quiz?.questions).toHaveLength(3);
  });

  it("répond 404 pour le quiz d\u2019un autre, un identifiant inconnu ou une autre génération", async () => {
    const user = await newUser();
    const other = await newUser();
    const theirs = await insert(other, { status: "succeeded", output: QUIZ });
    const solution = await insert(user, { type: "solution", input: "Résous x" });

    for (const id of [theirs, solution, randomUUID(), "pas-un-id"]) {
      expect((await get(user, id)).status).toBe(404);
    }
  });
  describe("fiche de révision (STU-027)", () => {
    const NOTES = {
      kind: "lesson",
      title: "Pythagore",
      objective: "le théorème de Pythagore",
      sections: [
        {
          title: "Le théorème",
          points: [1, 2, 3].map((n) => ({
            type: "fact",
            text: `Point ${n}`,
            source: { page: 0, quote: "une phrase entière du cours" },
          })),
        },
      ],
    };
    const read = (userId: string | null, id: string) =>
      app.request(`/v1/notes/${id}`, { headers: userId ? { "x-test-user": userId } : {} });

    it("rend la fiche prête avec son cours, sans coût ni modèle", async () => {
      const user = await newUser();
      const documentId = await course(user);
      const id = await insert(user, {
        type: "notes",
        documentId,
        status: "succeeded",
        output: NOTES,
        costMicroEur: 99,
      });
      const res = await read(user, id);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const raw = await res.json();
      expect(JSON.stringify(raw)).not.toMatch(/cost|model|moderation/i);
      const body = NotesDetail.parse(raw);
      expect(body).toMatchObject({
        status: "succeeded",
        document: { id: documentId, title: "Cours de maths" },
        error: null,
      });
      expect(body.notes?.title).toBe("Pythagore");
    });

    it("ne rend ni un quiz, ni la fiche d'un autre élève, ni un résultat illisible", async () => {
      const user = await newUser();
      const other = await newUser();
      const quiz = await insert(user, { status: "succeeded", output: QUIZ });
      expect((await read(user, quiz)).status).toBe(404);
      const notes = await insert(user, { type: "notes", status: "succeeded", output: NOTES });
      expect((await get(user, notes)).status).toBe(404);
      expect((await read(other, notes)).status).toBe(404);

      const broken = await insert(user, {
        type: "notes",
        status: "succeeded",
        output: { kind: "x" },
      });
      const body = NotesDetail.parse(await (await read(user, broken)).json());
      expect(body).toMatchObject({ status: "failed", error: "invalid_output", notes: null });
    });
  });
});
