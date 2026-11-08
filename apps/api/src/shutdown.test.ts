import { describe, expect, it, vi } from "vitest";
import { createShutdown, type ClosableServer } from "./shutdown.ts";

function fakeServer(err?: Error, delayMs = 0): ClosableServer {
  return { close: (cb) => setTimeout(() => cb(err), delayMs) };
}

describe("createShutdown", () => {
  it("ferme le serveur puis les ressources dans l'ordre, et sort avec 0", async () => {
    const order: string[] = [];
    const exit = vi.fn();
    const shutdown = createShutdown({
      server: { close: (cb) => (order.push("server"), cb()) },
      resources: [async () => void order.push("api"), async () => void order.push("auth")],
      exit,
      log: () => {},
    });
    await shutdown("SIGTERM");
    expect(order).toEqual(["server", "api", "auth"]);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("ignore un second signal", async () => {
    const close = vi.fn(async () => {});
    const exit = vi.fn();
    const shutdown = createShutdown({
      server: fakeServer(),
      resources: [close],
      exit,
      log: () => {},
    });
    await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT")]);
    expect(close).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledOnce();
  });

  it("sort avec 1 si une fermeture échoue", async () => {
    const exit = vi.fn();
    const shutdown = createShutdown({
      server: fakeServer(new Error("boom")),
      resources: [],
      exit,
      log: () => {},
    });
    await shutdown("SIGTERM");
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("force la sortie avec 1 au-delà du délai", async () => {
    vi.useFakeTimers();
    try {
      const exit = vi.fn();
      const shutdown = createShutdown({
        server: { close: () => {} }, // ne rappelle jamais
        resources: [],
        timeoutMs: 1000,
        exit,
        log: () => {},
      });
      void shutdown("SIGTERM");
      await vi.advanceTimersByTimeAsync(1000);
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
