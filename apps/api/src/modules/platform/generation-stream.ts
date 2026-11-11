import { eq, generations, withUser, type Db } from "@studia/db";
import { isEventId, isTerminal, type GenerationEventBus } from "@studia/events";
import type { SseEvent } from "@studia/schemas";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AuthService } from "../identity/auth.ts";
import { requireSession, type AuthedEnv } from "../identity/session.ts";

export interface GenerationStreamDeps {
  auth: AuthService;
  /** Connexion studia_api : la génération est lue sous RLS, donc seulement celle de l'élève. */
  apiDb: Db;
  events: GenerationEventBus;
  /**
   * Durée maximale d'une connexion ; au-delà, le navigateur se reconnecte et reprend. La session
   * et la propriété ne sont vérifiées qu'à l'ouverture : cette durée borne ce qu'un flux peut
   * encore recevoir après une déconnexion ou un retrait de consentement.
   */
  maxStreamMs?: number;
  /** Intervalle des commentaires de maintien (les proxys coupent les connexions muettes). */
  heartbeatMs?: number;
  /** Flux ouverts en même temps par élève : chacun occupe une connexion Redis. */
  maxStreamsPerUser?: number;
  /** Arrêt de l'API : les flux ouverts sont fermés, les navigateurs se reconnectent ailleurs. */
  shutdown?: AbortSignal | undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fin annoncée pour une génération terminée dont la mémoire tampon ne la contient pas. */
const CLOSING: Record<string, SseEvent> = {
  succeeded: { type: "done" },
  failed: { type: "error", code: "generation_failed", message: "" },
  canceled: { type: "error", code: "generation_canceled", message: "" },
};

/**
 * GET /v1/generations/:id/stream — diffusion SSE d'une génération (docs/ARCHITECTURE.md).
 * Chaque événement porte un identifiant ; le navigateur le renvoie dans `Last-Event-ID` à la
 * reconnexion et la diffusion reprend juste après.
 */
export function generationRoutes(deps: GenerationStreamDeps) {
  const maxStreamMs = deps.maxStreamMs ?? 2 * 60 * 1000;
  const heartbeatMs = deps.heartbeatMs ?? 15_000;
  const maxStreamsPerUser = deps.maxStreamsPerUser ?? 4;
  const openStreams = new Map<string, number>();
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(deps.auth));

  routes.get("/:id/stream", async (c) => {
    const generationId = c.req.param("id");
    const userId = c.get("userId");
    // Même réponse pour « inconnue » et « à quelqu'un d'autre » : on ne révèle pas l'existence.
    if (!UUID.test(generationId)) return c.json({ error: "not_found" }, 404);

    const after = c.req.header("last-event-id");
    if (after !== undefined && !isEventId(after)) {
      return c.json({ error: "invalid_last_event_id" }, 400);
    }

    const [generation] = await withUser(deps.apiDb, userId, (tx) =>
      tx
        .select({ status: generations.status })
        .from(generations)
        .where(eq(generations.id, generationId)),
    );
    if (!generation) return c.json({ error: "not_found" }, 404);

    const count = openStreams.get(userId) ?? 0;
    if (count >= maxStreamsPerUser) return c.json({ error: "too_many_streams" }, 429);
    openStreams.set(userId, count + 1);

    const controller = new AbortController();
    const stop = () => controller.abort();
    let limit: NodeJS.Timeout | undefined;
    let heartbeat: NodeJS.Timeout | undefined;
    let released = false;
    // Appelé à la fin normale comme à la déconnexion : une écriture bloquée par un client qui
    // ne lit plus n'atteindrait jamais le `finally`.
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(limit);
      clearInterval(heartbeat);
      deps.shutdown?.removeEventListener("abort", stop);
      const remaining = (openStreams.get(userId) ?? 1) - 1;
      if (remaining > 0) openStreams.set(userId, remaining);
      else openStreams.delete(userId);
    };

    const response = streamSSE(
      c,
      async (stream) => {
        stream.onAbort(() => {
          stop();
          release();
        });
        try {
          const closing = CLOSING[generation.status];
          if (closing) {
            // Génération terminée : on rejoue ce qui reste en mémoire tampon, sans attendre.
            // Si le tampon a expiré ou n'a pas reçu sa fin (worker interrompu), on la donne.
            let ended = false;
            for (const { id, event } of await deps.events.backlog(generationId, after)) {
              await stream.writeSSE({ id, event: event.type, data: JSON.stringify(event) });
              if ((ended = isTerminal(event))) break;
            }
            if (!ended)
              await stream.writeSSE({ event: closing.type, data: JSON.stringify(closing) });
            return;
          }

          if (deps.shutdown?.aborted) return;
          deps.shutdown?.addEventListener("abort", stop, { once: true });
          limit = setTimeout(stop, maxStreamMs);
          heartbeat = setInterval(() => {
            stream.write(": ping\n\n").catch(stop);
          }, heartbeatMs);
          const events = deps.events.subscribe(generationId, { after, signal: controller.signal });
          for await (const { id, event } of events) {
            await stream.writeSSE({ id, event: event.type, data: JSON.stringify(event) });
          }
        } finally {
          release();
        }
      },
      async (err) => {
        // Le flux est déjà ouvert : on ne peut plus répondre 500. Le navigateur se reconnecte.
        // Nom et code seulement (ECONNREFUSED…) : jamais le message, qui peut citer une URL.
        const code = (err as { code?: unknown }).code;
        console.error(
          JSON.stringify({
            level: "error",
            path: "/v1/generations/:id/stream",
            name: err.name,
            ...(typeof code === "string" ? { code } : {}),
          }),
        );
      },
    );
    // Contenu personnel : jamais mis en cache ; pas de mise en tampon par un proxy (nginx).
    response.headers.set("cache-control", "no-store");
    response.headers.set("x-accel-buffering", "no");
    return response;
  });

  return routes;
}
