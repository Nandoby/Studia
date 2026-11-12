import {
  abandonGeneration,
  continueGeneration,
  GenerationStartError,
  startGeneration,
  type Db,
} from "@studia/db";
import {
  CreateGenerationRequest,
  CreateGenerationResponse,
  TutorReplyRequest,
} from "@studia/schemas";
import { Hono, type Context } from "hono";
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
  conversation_not_found: 404,
  conversation_full: 409,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /v1/generations — lance une génération (docs/ARCHITECTURE.md). L'accès, le solde et la
 * réservation du crédit sont contrôlés en base, dans la même transaction que la création ;
 * l'API ne fait que valider la forme de la demande et mettre le job en file.
 */
export function generationCreateRoutes(deps: GenerationCreateDeps) {
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(deps.auth));

  /**
   * Crée la génération (refus métier → code et statut), la met en file et répond 202. Sans job,
   * elle resterait en attente pour toujours : on la clôt et, s'il y en avait un, on rend le crédit.
   * Si la base flanche aussi, le balai des générations bloquées s'en chargera (STU-086).
   */
  async function launch(c: Context<AuthedEnv>, create: () => Promise<string>) {
    let generationId: string;
    try {
      generationId = await create();
    } catch (err) {
      if (err instanceof GenerationStartError) return c.json({ error: err.code }, STATUS[err.code]);
      throw err;
    }

    try {
      await deps.queue.enqueue(generationId);
    } catch {
      await abandonGeneration(deps.apiDb, c.get("userId"), generationId).catch(() => false);
      return c.json({ error: "queue_unavailable" }, 503);
    }

    const response = CreateGenerationResponse.parse({
      generationId,
      streamUrl: `/v1/generations/${generationId}/stream`,
    });
    return c.json(response, 202);
  }

  routes.post("/", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = CreateGenerationRequest.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid_input" }, 422);
    return launch(c, () => startGeneration(deps.apiDb, c.get("userId"), parsed.data));
  });

  /**
   * POST /v1/generations/:id/replies — message de l'élève dans un exercice guidé par le tuteur
   * (ADR-0009). `:id` est le premier tour de l'exercice. Même réponse qu'à la création : la
   * réponse du tuteur se lit sur le flux de la nouvelle génération.
   */
  routes.post("/:id/replies", async (c) => {
    const conversationId = c.req.param("id");
    // Même réponse pour « inconnue » et « à quelqu'un d'autre » : on ne révèle pas l'existence.
    if (!UUID.test(conversationId)) return c.json({ error: "conversation_not_found" }, 404);
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = TutorReplyRequest.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid_input" }, 422);
    return launch(c, () =>
      continueGeneration(deps.apiDb, c.get("userId"), { conversationId, input: parsed.data.input }),
    );
  });

  return routes;
}
