import type { SseEvent } from "@studia/schemas";
import { isTerminal, type GenerationEventBus, type StoredEvent } from "./bus.ts";

/** Compare deux identifiants « millisecondes-séquence » (même ordre que Redis). */
function isAfter(id: string, reference: string): boolean {
  const [a1 = 0n, a2 = 0n] = id.split("-").map(BigInt);
  const [b1 = 0n, b2 = 0n] = reference.split("-").map(BigInt);
  return a1 > b1 || (a1 === b1 && a2 > b2);
}

/** Bus en mémoire, pour les tests : même contrat que le bus Redis, sans expiration. */
export function createMemoryEventBus(): GenerationEventBus {
  const streams = new Map<string, StoredEvent[]>();
  const waiters = new Set<() => void>();
  let sequence = 0;

  const wake = () => {
    for (const resolve of waiters) resolve();
    waiters.clear();
  };

  return {
    async publish(generationId: string, event: SseEvent) {
      const id = `${++sequence}-0`;
      const stream = streams.get(generationId) ?? [];
      stream.push({ id, event });
      streams.set(generationId, stream);
      wake();
      return id;
    },
    async backlog(generationId, after = "0-0") {
      return (streams.get(generationId) ?? []).filter((e) => isAfter(e.id, after));
    },
    async *subscribe(generationId, { after = "0-0", signal } = {}) {
      let last = after;
      signal?.addEventListener("abort", wake, { once: true });
      try {
        while (!signal?.aborted) {
          const pending = (streams.get(generationId) ?? []).filter((e) => isAfter(e.id, last));
          for (const stored of pending) {
            last = stored.id;
            yield stored;
            if (isTerminal(stored.event)) return;
          }
          if (pending.length === 0) await new Promise<void>((resolve) => waiters.add(resolve));
        }
      } finally {
        signal?.removeEventListener("abort", wake);
      }
    },
    async close() {
      wake();
    },
  };
}
