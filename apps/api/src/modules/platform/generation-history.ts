import { and, desc, generations, isNull, sql, withUser, type Db } from "@studia/db";
import { ExerciseDetail, ExerciseList, Solution, TutorTurn } from "@studia/schemas";
import { Hono } from "hono";
import type { AuthService } from "../identity/auth.ts";
import { requireSession, type AuthedEnv } from "../identity/session.ts";

export interface GenerationHistoryDeps {
  auth: AuthService;
  /** Connexion studia_api : lecture sous RLS, donc seulement les exercices de l'élève. */
  apiDb: Db;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_SIZE = 20;
const EXCERPT_CHARS = 140;
/** Au-delà, une génération en cours est tenue pour bloquée (le balai du worker la clôt). */
const ACTIVE_WINDOW = sql`now() - interval '15 minutes'`;

const streamOf = (generationId: string) => ({
  generationId,
  streamUrl: `/v1/generations/${generationId}/stream`,
});

/**
 * Historique des exercices (STU-086). Un exercice = une solution, ou le premier tour d'un
 * exercice guidé (ADR-0009). Seules les colonnes utiles à l'affichage sont lues : ni coût, ni
 * modèle, ni trace de modération (le rôle de l'élève n'y a d'ailleurs pas accès).
 */
export function generationHistoryRoutes(deps: GenerationHistoryDeps) {
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(deps.auth));

  // GET /v1/generations — les derniers exercices de l'élève, du plus récent au plus ancien.
  routes.get("/", async (c) => {
    const rows = await withUser(deps.apiDb, c.get("userId"), (tx) =>
      tx
        .select({
          id: generations.id,
          type: generations.type,
          exam: generations.examMode,
          status: generations.status,
          excerpt: sql<string>`left(coalesce(${generations.input}, ''), ${EXCERPT_CHARS})`,
          createdAt: generations.createdAt,
        })
        .from(generations)
        .where(
          and(
            isNull(generations.conversationId),
            sql`${generations.type} in ('solution', 'tutor')`,
          ),
        )
        .orderBy(desc(generations.createdAt))
        .limit(LIST_SIZE),
    );
    const body = ExerciseList.parse({
      exercises: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    });
    c.header("cache-control", "no-store");
    return c.json(body);
  });

  // GET /v1/generations/:id — un exercice à réafficher, avec ses échanges s'il est guidé.
  routes.get("/:id", async (c) => {
    const id = c.req.param("id");
    // Même réponse pour « inconnu » et « à quelqu'un d'autre » : on ne révèle pas l'existence.
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);

    const rows = await withUser(deps.apiDb, c.get("userId"), (tx) =>
      tx
        .select({
          id: generations.id,
          conversationId: generations.conversationId,
          type: generations.type,
          exam: generations.examMode,
          status: generations.status,
          input: generations.input,
          output: generations.output,
          error: generations.error,
          createdAt: generations.createdAt,
          active: sql<boolean>`${generations.status} in ('queued', 'running') and ${generations.createdAt} > ${ACTIVE_WINDOW}`,
        })
        .from(generations)
        .where(sql`${generations.id} = ${id} or ${generations.conversationId} = ${id}`)
        .orderBy(generations.createdAt, generations.id),
    );
    const root = rows.find((r) => r.id === id && r.conversationId === null);
    if (!root || (root.type !== "solution" && root.type !== "tutor")) {
      return c.json({ error: "not_found" }, 404);
    }

    const solution = root.type === "solution" ? Solution.safeParse(root.output) : null;
    const turns = [];
    if (root.type === "tutor") {
      for (const row of rows) {
        const turn = row.status === "succeeded" ? TutorTurn.safeParse(row.output) : null;
        if (!turn?.success) continue;
        // L'énoncé est déjà dans `input` : pas répété pour le premier tour.
        turns.push({ input: row.id === id ? "" : (row.input ?? ""), ...turn.data });
      }
    }
    const active = rows.find((r) => r.active);

    const body = ExerciseDetail.parse({
      id: root.id,
      type: root.type,
      exam: root.exam,
      status: root.status,
      input: root.input ?? "",
      createdAt: root.createdAt.toISOString(),
      error: root.status === "failed" ? (root.error ?? "generation_failed") : null,
      solution: solution?.success ? solution.data : null,
      turns,
      pending: active ? streamOf(active.id) : null,
    });
    c.header("cache-control", "no-store");
    return c.json(body);
  });

  return routes;
}
