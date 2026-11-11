import { abandonGeneration, GenerationStartError, startGeneration, type Db } from "@studia/db";
import { CreateGenerationRequest, CreateGenerationResponse } from "@studia/schemas";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AuthService } from "../identity/auth.ts";
import { requireSession, type AuthedEnv } from "../identity/session.ts";

/** Mise en file d'une génération pour le worker (BullMQ en production, faux en test). */
export interface GenerationQueue {
  enqueue(generationId: string): Promise<void>;
}

export interface GenerationCreateDeps {
  auth: AuthService;
  /** Connexion studia_api : accès, solde et création passent par la base, sous `withUser`. */
  apiDb: Db;
  queue: GenerationQueue;
}

const STATUS: Record<GenerationStartError["code"], ContentfulStatusCode> = {
  access_required: 403,
  invalid_input: 422,
  too_many_active: 429,
  insufficient_credits: 402,
};

/**
 * POST /v1/generations — lance une génération (docs/ARCHITECTURE.md). L'accès, le solde et la
 * réservation du crédit sont contrôlés en base, dans la même transaction que la création ;
 * l'API ne fait que valider la forme de la demande et mettre le job en file.
 */
export function generationCreateRoutes(deps: GenerationCreateDeps) {
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(deps.auth));

  routes.post("/", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = CreateGenerationRequest.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid_input" }, 422);
    const userId = c.get("userId");

    let generationId: string;
    try {
      generationId = await startGeneration(deps.apiDb, userId, parsed.data);
    } catch (err) {
      if (err instanceof GenerationStartError) return c.json({ error: err.code }, STATUS[err.code]);
      throw err;
    }

    try {
      await deps.queue.enqueue(generationId);
    } catch {
      // Sans job, la génération resterait en attente pour toujours : on la clôt et on rembourse.
      // Si la base flanche aussi, le balai des générations bloquées s'en chargera (STU-086).
      await abandonGeneration(deps.apiDb, userId, generationId).catch(() => false);
      return c.json({ error: "queue_unavailable" }, 503);
    }

    const response = CreateGenerationResponse.parse({
      generationId,
      streamUrl: `/v1/generations/${generationId}/stream`,
    });
    return c.json(response, 202);
  });

  return routes;
}
