import { SseEvent } from "@studia/schemas";
import { Redis } from "ioredis";
import {
  BUFFER_TTL_SECONDS,
  isTerminal,
  type GenerationEventBus,
  type StoredEvent,
} from "./bus.ts";

/** Une génération produit quelques centaines d'événements ; au-delà, on coupe les plus anciens. */
const MAX_EVENTS = 5000;
/** Attente maximale d'un XREAD : borne le délai de prise en compte d'une annulation. */
const BLOCK_MS = 5000;

const keyOf = (generationId: string) => `generation:${generationId}:events`;

/**
 * Bus sur un flux Redis/Valkey par génération. Chaque abonné ouvre sa propre connexion, parce
 * qu'une lecture bloquante monopolise la sienne ; elle est fermée dès la fin de la lecture.
 */
export function createRedisEventBus(url: string): GenerationEventBus {
  // lazyConnect : l'API démarre même si Redis est momentanément indisponible.
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 2 });
  // Sans écouteur, une erreur de connexion ferait planter le processus ; l'appel en cours échoue.
  redis.on("error", () => {});

  return {
    async publish(generationId, event) {
      const key = keyOf(generationId);
      const results = await redis
        .multi()
        .xadd(key, "MAXLEN", "~", MAX_EVENTS, "*", "e", JSON.stringify(event))
        .expire(key, BUFFER_TTL_SECONDS)
        .exec();
      const [error, id] = results?.[0] ?? [new Error("transaction Redis annulée"), null];
      if (error || typeof id !== "string") throw error ?? new Error("XADD sans identifiant");
      return id;
    },

    async backlog(generationId, after) {
      // « ( » : borne exclusive, on ne renvoie pas l'événement déjà reçu.
      const entries = await redis.xrange(keyOf(generationId), after ? `(${after}` : "-", "+");
      return entries.flatMap(([id, fields]) => decode(id, fields));
    },

    async *subscribe(generationId, { after = "0-0", signal } = {}) {
      const key = keyOf(generationId);
      const reader = redis.duplicate({ lazyConnect: false, maxRetriesPerRequest: 0 });
      reader.on("error", () => {});
      const stop = () => reader.disconnect();
      signal?.addEventListener("abort", stop, { once: true });
      let last = after;
      try {
        while (!signal?.aborted) {
          const reply = await reader.xread("COUNT", 100, "BLOCK", BLOCK_MS, "STREAMS", key, last);
          for (const [id, fields] of reply?.[0]?.[1] ?? []) {
            last = id;
            for (const stored of decode(id, fields)) {
              yield stored;
              if (isTerminal(stored.event)) return;
            }
          }
        }
      } catch (err) {
        // La déconnexion provoquée par l'annulation fait échouer la lecture en cours.
        if (!signal?.aborted) throw err;
      } finally {
        signal?.removeEventListener("abort", stop);
        reader.disconnect();
      }
    },

    async close() {
      redis.disconnect();
    },
  };
}

/** Champ « e » écrit par publish ; une entrée illisible est ignorée, pas diffusée. */
function decode(id: string, fields: string[]): StoredEvent[] {
  const parsed = SseEvent.safeParse(safeJson(fields[1]));
  return parsed.success ? [{ id, event: parsed.data }] : [];
}

function safeJson(value: string | undefined): unknown {
  try {
    return JSON.parse(value ?? "");
  } catch {
    return null;
  }
}
