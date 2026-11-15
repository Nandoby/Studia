import { createMemoryEventBus } from "@studia/events";
import { describe, expect, it, vi } from "vitest";
import { sweepDocumentIngests, sweepStaleGenerations } from "./sweep.ts";

describe("sweepStaleGenerations", () => {
  it("annonce la fin sur le flux de chaque génération close", async () => {
    const events = createMemoryEventBus();

    const count = await sweepStaleGenerations({ failStale: async () => ["a", "b"], events });

    expect(count).toBe(2);
    for (const id of ["a", "b"]) {
      expect((await events.backlog(id)).map((e) => e.event)).toEqual([
        { type: "error", code: "timeout", message: "" },
      ]);
    }
  });

  it("ne lève pas si la base est indisponible : le passage suivant rattrapera", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = createMemoryEventBus();

    const count = await sweepStaleGenerations({
      failStale: async () => {
        throw new Error("base indisponible");
      },
      events,
    });

    expect(count).toBe(0);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("continue si un flux ne peut pas être prévenu", async () => {
    const events = createMemoryEventBus();
    const publish = vi.spyOn(events, "publish").mockRejectedValueOnce(new Error("Redis"));

    expect(await sweepStaleGenerations({ failStale: async () => ["a", "b"], events })).toBe(2);
    expect(publish).toHaveBeenCalledTimes(2);
  });
});

describe("sweepDocumentIngests", () => {
  it("remet en file les photos reçues qui attendent, même si l'une échoue", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const enqueue = vi.fn(async (id: string) => {
      if (id === "a") throw new Error("Redis");
    });

    const count = await sweepDocumentIngests({
      sweep: async () => ({ failed: 1, waiting: ["a", "b"] }),
      enqueue,
    });

    expect(count).toBe(3);
    expect(enqueue.mock.calls.map(([id]) => id)).toEqual(["a", "b"]);
    log.mockRestore();
  });

  it("ne lève pas si la base est indisponible", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const count = await sweepDocumentIngests({
      sweep: async () => {
        throw new Error("base indisponible");
      },
      enqueue: async () => {},
    });
    expect(count).toBe(0);
    log.mockRestore();
  });
});
