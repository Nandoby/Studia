import { documents, eq, generations, sql, withUser, type Db } from "@studia/db";
import { Notes, NotesDetail, Quiz, QuizDetail } from "@studia/schemas";
import { Hono } from "hono";
import type { z } from "zod";
import type { AuthService } from "../identity/auth.ts";
import { requireSession, type AuthedEnv } from "../identity/session.ts";

export interface QuizDeps {
  auth: AuthService;
  /** Connexion studia_api : lecture sous RLS, donc seulement les générations de l'élève. */
  apiDb: Db;
  rateLimit?: (key: string, rule: { windowMs: number; max: number }) => Promise<boolean>;
}

/** L'écran relit une génération en préparation toutes les 1,5 seconde : large pour deux onglets. */
const READ_RATE = { windowMs: 60_000, max: 120 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Au-delà, une génération en cours est tenue pour bloquée (le balai du worker la clôt). */
const ACTIVE_WINDOW = sql`now() - interval '15 minutes'`;

interface CourseArtifact<K extends "quiz" | "notes"> {
  type: K;
  /** Résultat attendu en base (`generations.output`), revalidé à la lecture. */
  output: z.ZodType;
  /** Corps de la réponse, le résultat sous la clé `type`. */
  detail: z.ZodType;
}

/**
 * Lecture d'une génération tirée d'un cours : quiz (STU-030, ADR-0013) ou fiche (STU-027,
 * ADR-0014). Créée par `POST /v1/generations` (`{ type, documentId }`), rendue ici une fois
 * prête. Ni coût, ni modèle, ni trace de modération ne sont lus.
 */
function courseArtifactRoutes<K extends "quiz" | "notes">(deps: QuizDeps, kind: CourseArtifact<K>) {
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(deps.auth));

  routes.get("/:id", async (c) => {
    const limited =
      deps.rateLimit && !(await deps.rateLimit(`${kind.type}:read:${c.get("userId")}`, READ_RATE));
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
    if (!row || row.type !== kind.type) return c.json({ error: "not_found" }, 404);

    const result = row.status === "succeeded" ? kind.output.safeParse(row.output) : null;
    // Résultat illisible en base, ou génération restée en attente : présenté comme un échec.
    const broken = (row.status === "succeeded" && !result?.success) || row.stale;
    const body = kind.detail.parse({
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
      [kind.type]: result?.success ? result.data : null,
      createdAt: row.createdAt.toISOString(),
    });
    c.header("cache-control", "no-store");
    return c.json(body as Record<string, unknown>);
  });

  return routes;
}

/**
 * GET /v1/quizzes/:id — un quiz de l'élève, bonnes réponses comprises : la correction se fait à
 * l'écran, question par question.
 */
export const quizRoutes = (deps: QuizDeps) =>
  courseArtifactRoutes(deps, { type: "quiz", output: Quiz, detail: QuizDetail });

/** GET /v1/notes/:id — une fiche de révision de l'élève, avec les passages du cours. */
export const notesRoutes = (deps: QuizDeps) =>
  courseArtifactRoutes(deps, { type: "notes", output: Notes, detail: NotesDetail });
