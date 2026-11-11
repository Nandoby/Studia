import { randomUUID } from "node:crypto";
import type { SseEvent } from "@studia/schemas";
import { afterAll, describe, expect, it } from "vitest";
import { isEventId, type GenerationEventBus, type StoredEvent } from "./bus.ts";
import { createMemoryEventBus } from "./memory.ts";
import { createRedisEventBus } from "./redis.ts";

try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const redisUrl = process.env.REDIS_URL;

const delta = (text: string): SseEvent => ({ type: "delta", text });
const done: SseEvent = { type: "done" };

async function collect(stream: AsyncGenerator<StoredEvent>): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  for await (const stored of stream) events.push(stored.event);
  return events;
}

describe("isEventId", () => {
  it("accepte la forme des identifiants de flux", () => {
    expect(isEventId("1731320000000-0")).toBe(true);
    expect(isEventId("3-0")).toBe(true);
  });

  it("refuse tout le reste", () => {
    for (const value of [
      "",
      "$",
      "0",
      "1-",
      "-1",
      "1-2-3",
      "1-0\n",
      "abc-0",
      "+",
      `${"9".repeat(20)}-0`,
    ]) {
      expect(isEventId(value)).toBe(false);
    }
  });
});

// Le même contrat pour les deux bus : celui des tests doit se comporter comme le vrai.
const buses: Array<[string, (() => GenerationEventBus) | null]> = [
  ["mémoire", createMemoryEventBus],
  ["Redis", redisUrl ? () => createRedisEventBus(redisUrl) : null],
];

describe.each(buses)("bus %s", (_name, create) => {
  const bus = create?.();
  afterAll(() => bus?.close());
  const run = it.skipIf(!bus);
  const b = bus as GenerationEventBus;

  run("rejoue les événements déjà publiés puis s'arrête à la fin", async () => {
    const id = randomUUID();
    await b.publish(id, delta("a"));
    await b.publish(id, delta("b"));
    await b.publish(id, done);

    expect(await collect(b.subscribe(id))).toEqual([delta("a"), delta("b"), done]);
  });

  run("suit les événements publiés après l'abonnement", async () => {
    const id = randomUUID();
    const received = collect(b.subscribe(id));
    await b.publish(id, delta("a"));
    await b.publish(id, { type: "error", code: "generation_failed", message: "" });

    expect((await received).map((e) => e.type)).toEqual(["delta", "error"]);
  });

  run("reprend après le dernier événement reçu", async () => {
    const id = randomUUID();
    await b.publish(id, delta("a"));
    const second = await b.publish(id, delta("b"));
    await b.publish(id, delta("c"));
    await b.publish(id, done);

    expect(await collect(b.subscribe(id, { after: second }))).toEqual([delta("c"), done]);
  });

  run("donne des identifiants croissants, valides pour une reprise", async () => {
    const id = randomUUID();
    const first = await b.publish(id, delta("a"));
    const second = await b.publish(id, done);

    expect(isEventId(first) && isEventId(second)).toBe(true);
    const ids = [];
    for await (const stored of b.subscribe(id)) ids.push(stored.id);
    expect(ids).toEqual([first, second]);
  });

  run("ne mélange pas deux générations", async () => {
    const [one, two] = [randomUUID(), randomUUID()];
    await b.publish(one, delta("un"));
    await b.publish(two, delta("deux"));
    await b.publish(one, done);
    await b.publish(two, done);

    expect(await collect(b.subscribe(one))).toEqual([delta("un"), done]);
  });

  run("lit la mémoire tampon sans attendre la suite", async () => {
    const id = randomUUID();
    expect(await b.backlog(id)).toEqual([]);
    const first = await b.publish(id, delta("a"));
    const second = await b.publish(id, delta("b"));

    expect(await b.backlog(id)).toEqual([
      { id: first, event: delta("a") },
      { id: second, event: delta("b") },
    ]);
    expect(await b.backlog(id, first)).toEqual([{ id: second, event: delta("b") }]);
    expect(await b.backlog(id, second)).toEqual([]);
  });

  run("s'arrête quand l'abonné annule, même sans événement", async () => {
    const controller = new AbortController();
    const received = collect(b.subscribe(randomUUID(), { signal: controller.signal }));
    setTimeout(() => controller.abort(), 50);

    expect(await received).toEqual([]);
  });
});
