import { documents, eq, generations, sql, withUser, type Db } from "@studia/db";
import { Quiz, QuizDetail } from "@studia/schemas";
import { Hono } from "hono";
import type { AuthService } from "../identity/auth.ts";
import { requireSession, type AuthedEnv } from "../identity/session.ts";

export interface QuizDeps {
  auth: AuthService;
  /** Connexion studia_api : lecture sous RLS, donc seulement les quiz de l'élève. */
  apiDb: Db;
  rateLimit?: (key: string, rule: { windowMs: number; max: number }) => Promise<boolean>;
}

/** L'écran relit un quiz en préparation toutes les 1,5 seconde : large pour deux onglets. */
const READ_RATE = { windowMs: 60_000, max: 120 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Au-delà, une génération en cours est tenue pour bloquée (le balai du worker la clôt). */
const ACTIVE_WINDOW = sql`now() - interval '15 minutes'`;

/**
 * Quiz tiré d'un cours (STU-030, ADR-0013). Le quiz est créé par `POST /v1/generations`
 * (`{ type: "quiz", documentId }`) ; cette route le rend une fois prêt, bonnes réponses
 * comprises : la correction se fait à l'écran, question par question. Ni coût, ni modèle, ni
 * trace de modération ne sont lus.
 */
export function quizRoutes(deps: QuizDeps) {
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(deps.auth));

  // GET /v1/quizzes/:id — un quiz de l'élève : en cours, prêt ou en échec.
  routes.get("/:id", async (c) => {
    const limited =
      deps.rateLimit && !(await deps.rateLimit(`quiz:read:${c.get("userId")}`, READ_RATE));
    if (limited) return c.json({ error: "rate_limited" }, 429);
    const id = c.req.param("id");
    // Même réponse pour « inconnu » et « à quelqu'un d'autre » : on ne révèle pas l'existence.
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);

    const [row] = await withUser(deps.apiDb, c.get("userId"), (tx) =>
      tx
        .select({
          id: generations.id,
          type: generations.type,
          status: generations.status,
          output: generations.output,
          error: generations.error,
          createdAt: generations.createdAt,
          stale: sql<boolean>`${generations.status} in ('queued', 'running') and ${generations.createdAt} <= ${ACTIVE_WINDOW}`,
          documentId: documents.id,
          documentTitle: documents.title,
        })
        .from(generations)
        // La RLS de `documents` s'applique à la jointure : un cours supprimé donne null.
        .leftJoin(documents, eq(documents.id, generations.documentId))
        .where(eq(generations.id, id.toLowerCase())),
    );
    if (!row || row.type !== "quiz") return c.json({ error: "not_found" }, 404);

    const quiz = row.status === "succeeded" ? Quiz.safeParse(row.output) : null;
    // Résultat illisible en base, ou génération restée en attente : présenté comme un échec.
    const broken = (row.status === "succeeded" && !quiz?.success) || row.stale;
    const body = QuizDetail.parse({
      id: row.id,
      status: broken ? "failed" : row.status,
      document:
        row.documentId && row.documentTitle !== null
          ? { id: row.documentId, title: row.documentTitle }
          : null,
      error: broken
        ? row.stale
          ? "timeout"
          : "invalid_output"
        : row.status === "failed"
          ? (row.error ?? "generation_failed")
          : null,
      quiz: quiz?.success ? quiz.data : null,
      createdAt: row.createdAt.toISOString(),
    });
    c.header("cache-control", "no-store");
    return c.json(body);
  });

  return routes;
}
