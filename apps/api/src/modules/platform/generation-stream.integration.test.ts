import { randomUUID } from "node:crypto";
import { createDb, generations, users } from "@studia/db";
import { createTestDatabase, type TestDatabase } from "@studia/db/testing";
import { createMemoryEventBus, type GenerationEventBus } from "@studia/events";
import { ApiError, SseEvent } from "@studia/schemas";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthService } from "../identity/auth.ts";
import { generationRoutes } from "./generation-stream.ts";

try {
  process.loadEnvFile(new URL("../../../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

interface Frame {
  id?: string;
  event?: string;
  data?: string;
  comment?: string;
}

/** Découpe un corps SSE en trames (séparées par une ligne vide). */
function parseFrames(body: string): Frame[] {
  return body
    .split("\n\n")
    .filter((block) => block.trim() !== "")
    .map((block) => {
      const frame: Frame = {};
      for (const line of block.split("\n")) {
        if (line.startsWith(":")) frame.comment = line.slice(1).trim();
        else if (line.startsWith("id: ")) frame.id = line.slice(4);
        else if (line.startsWith("event: ")) frame.event = line.slice(7);
        else if (line.startsWith("data: ")) frame.data = line.slice(6);
      }
      return frame;
    });
}

const eventsOf = (frames: Frame[]) =>
  frames.filter((f) => f.data !== undefined).map((f) => SseEvent.parse(JSON.parse(f.data ?? "")));

describe.skipIf(!baseUrl)("GET /v1/generations/:id/stream (STU-022)", () => {
  let testDb: TestDatabase;
  let owner: ReturnType<typeof createDb>;
  let apiPool: ReturnType<typeof createDb>;
  let events: GenerationEventBus;
  let app: Hono;
  let stopping: AbortController;
  const alice = randomUUID();
  const bob = randomUUID();

  // Session factice : l'identité vient d'un en-tête de test. Le reste (RLS) est réel.
  const auth: AuthService = {
    handler: async () => new Response(null, { status: 404 }),
    getSession: async (headers) => {
      const userId = headers.get("x-test-user");
      return userId ? { userId, headers: null } : null;
    },
  };

  async function createGeneration(
    userId: string,
    status: "queued" | "running" | "succeeded" | "failed" | "canceled" = "running",
  ) {
    const [row] = await owner.db
      .insert(generations)
      .values({ userId, type: "solution", model: "test", status })
      .returning({ id: generations.id });
    return row?.id as string;
  }

  const open = (id: string, userId: string | null, headers: Record<string, string> = {}) =>
    app.request(`/v1/generations/${id}/stream`, {
      headers: { ...(userId ? { "x-test-user": userId } : {}), ...headers },
    });

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 1 });
    apiPool = createDb(testDb.urlAs("studia_api"), { max: 2 });
    await owner.db.insert(users).values([
      { id: alice, email: "alice@example.test", ageBand: "adult" },
      { id: bob, email: "bob@example.test", ageBand: "adult" },
    ]);
  }, 60_000);

  beforeEach(() => {
    stopping = new AbortController();
    events = createMemoryEventBus();
    app = new Hono().route(
      "/v1/generations",
      generationRoutes({
        auth,
        apiDb: apiPool.db,
        events,
        heartbeatMs: 20,
        maxStreamMs: 400,
        maxStreamsPerUser: 2,
        shutdown: stopping.signal,
      }),
    );
  });

  afterAll(async () => {
    await owner?.close();
    await apiPool?.close();
    await testDb?.drop();
  });

  it("diffuse les événements avec leur identifiant, puis ferme à la fin", async () => {
    const id = await createGeneration(alice);
    const first = await events.publish(id, { type: "status", status: "running" });
    await events.publish(id, { type: "delta", text: "Bon" });
    await events.publish(id, { type: "delta", text: "jour\nligne 2" });
    await events.publish(id, { type: "done" });

    const res = await open(id, alice);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const frames = parseFrames(await res.text());
    expect(frames.map((f) => f.event)).toEqual(["status", "delta", "delta", "done"]);
    expect(frames[0]?.id).toBe(first);
    expect(eventsOf(frames)[2]).toEqual({ type: "delta", text: "jour\nligne 2" });
  });

  it("suit une génération en cours jusqu'à son dernier événement", async () => {
    const id = await createGeneration(alice);
    const res = await open(id, alice);
    await events.publish(id, { type: "delta", text: "a" });
    await events.publish(id, { type: "error", code: "generation_failed", message: "" });

    expect(eventsOf(parseFrames(await res.text())).map((e) => e.type)).toEqual(["delta", "error"]);
  });

  it("reprend après Last-Event-ID sans renvoyer ce qui a déjà été reçu", async () => {
    const id = await createGeneration(alice);
    await events.publish(id, { type: "delta", text: "a" });
    const seen = await events.publish(id, { type: "delta", text: "b" });
    await events.publish(id, { type: "delta", text: "c" });
    await events.publish(id, { type: "done" });

    const res = await open(id, alice, { "last-event-id": seen });

    expect(eventsOf(parseFrames(await res.text()))).toEqual([
      { type: "delta", text: "c" },
      { type: "done" },
    ]);
  });

  it("refuse un Last-Event-ID mal formé", async () => {
    const id = await createGeneration(alice);
    for (const value of ["$", "abc", "1-0; DEL x"]) {
      const res = await open(id, alice, { "last-event-id": value });
      expect(res.status).toBe(400);
      expect(ApiError.parse(await res.json()).error).toBe("invalid_last_event_id");
    }
  });

  it("exige une session", async () => {
    const res = await open(await createGeneration(alice), null);
    expect(res.status).toBe(401);
  });

  it("répond 404 pour la génération d'un autre élève, comme pour une inconnue", async () => {
    const id = await createGeneration(alice);
    await events.publish(id, { type: "delta", text: "secret" });

    for (const target of [id, randomUUID(), "pas-un-uuid"]) {
      const res = await open(target, bob);
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain("secret");
    }
  });

  it.each([
    ["succeeded", { type: "done" }],
    ["failed", { type: "error", code: "generation_failed", message: "" }],
    ["canceled", { type: "error", code: "generation_canceled", message: "" }],
  ] as const)(
    "annonce la fin d'une génération %s dont la mémoire tampon a expiré",
    async (status, expected) => {
      const res = await open(await createGeneration(alice, status), alice);

      expect(eventsOf(parseFrames(await res.text()))).toEqual([expected]);
    },
  );

  it("rejoue la mémoire tampon d'une génération terminée sans attendre la suite", async () => {
    const id = await createGeneration(alice, "succeeded");
    await events.publish(id, { type: "delta", text: "a" });
    await events.publish(id, { type: "done" });

    const res = await open(id, alice);

    expect(eventsOf(parseFrames(await res.text())).map((e) => e.type)).toEqual(["delta", "done"]);
  });

  it("donne la fin quand le tampon d'une génération échouée ne la contient pas", async () => {
    // Worker interrompu : la base dit « failed », le tampon s'arrête au milieu.
    const id = await createGeneration(alice, "failed");
    await events.publish(id, { type: "delta", text: "a" });

    const res = await open(id, alice);

    expect(eventsOf(parseFrames(await res.text()))).toEqual([
      { type: "delta", text: "a" },
      { type: "error", code: "generation_failed", message: "" },
    ]);
  });

  it("referme aussitôt une reconnexion après la fin", async () => {
    const id = await createGeneration(alice, "succeeded");
    const last = await events.publish(id, { type: "done" });

    const res = await open(id, alice, { "last-event-id": last });

    expect(eventsOf(parseFrames(await res.text()))).toEqual([{ type: "done" }]);
  });

  it("limite le nombre de flux ouverts par élève, sans gêner les autres", async () => {
    const id = await createGeneration(alice);
    const theirs = await createGeneration(bob);
    const opened = await Promise.all([open(id, alice), open(id, alice)]);

    const refused = await open(id, alice);
    expect(refused.status).toBe(429);
    expect(ApiError.parse(await refused.json()).error).toBe("too_many_streams");
    expect((await open(theirs, bob)).status).toBe(200);

    // Une fois les flux terminés, la place est rendue.
    await events.publish(id, { type: "done" });
    await Promise.all(opened.map((res) => res.text()));
    expect((await open(id, alice)).status).toBe(200);
  });

  it("rend la place quand l'élève ferme la page", async () => {
    const id = await createGeneration(alice);
    const first = await open(id, alice);
    const second = await open(id, alice);
    await first.body?.cancel();
    await second.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect((await open(id, alice)).status).toBe(200);
  });

  it("ferme les flux ouverts à l'arrêt de l'API", async () => {
    const id = await createGeneration(alice);
    const res = await open(id, alice);
    const started = Date.now();
    setTimeout(() => stopping.abort(), 30);

    await res.text();

    expect(Date.now() - started).toBeLessThan(300);
  });

  it("maintient la connexion puis la ferme à la durée maximale", async () => {
    const id = await createGeneration(alice);
    const started = Date.now();

    const frames = parseFrames(await (await open(id, alice)).text());

    expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    expect(frames.length).toBeGreaterThan(3);
    expect(frames.every((f) => f.comment === "ping")).toBe(true);
  });
});
