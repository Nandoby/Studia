import type { GenerationType } from "@studia/schemas";
import { and, eq, isNull, sql } from "drizzle-orm";
import { withUser, type Db } from "./client.ts";
import {
  creditLedger,
  documentFigures,
  documentPages,
  documents,
  generations,
  users,
} from "./schema/index.ts";

/**
 * Cycle de vie d'une génération (STU-023, ADR-0008).
 * - Côté API (rôle studia_api, sous `withUser`) : `startGeneration`, `abandonGeneration`.
 * - Côté worker (rôle propriétaire) : `claimGeneration`, `completeGeneration`, `failGeneration`.
 */

export type GenerationStartErrorCode =
  | "access_required"
  | "invalid_input"
  | "too_many_active"
  | "insufficient_credits"
  | "conversation_not_found"
  | "conversation_full"
  | "document_not_ready";

export class GenerationStartError extends Error {
  readonly code: GenerationStartErrorCode;
  constructor(code: GenerationStartErrorCode) {
    super(`Génération refusée : ${code}`);
    this.name = "GenerationStartError";
    this.code = code;
  }
}

/**
 * Codes SQLSTATE propres à studia_start_generation et studia_continue_generation. Aucun code standard : un
 * « permission denied » dû à un GRANT oublié doit rester une erreur 500, pas un refus d'accès.
 */
const START_ERRORS: Record<string, GenerationStartErrorCode> = {
  SG003: "access_required",
  SG004: "invalid_input",
  SG001: "too_many_active",
  SG002: "insufficient_credits",
  SG005: "conversation_not_found",
  SG006: "conversation_full",
  SG007: "document_not_ready",
};

/** Drizzle enveloppe l'erreur Postgres : le code SQLSTATE est sur l'une des causes. */
function sqlState(err: unknown): string | undefined {
  for (let e: unknown = err, depth = 0; e && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Crée la génération et réserve un crédit, dans une seule transaction. Lève
 * `GenerationStartError` si l'élève n'y a pas droit (accès, solde, trop de générations en cours).
 */
export async function startGeneration(
  apiDb: Db,
  userId: string,
  request:
    | { type: "solution" | "tutor"; input: string; exam?: boolean }
    /** Génération à partir d'un document de l'élève, déjà lu : quiz (STU-030), fiche (STU-027). */
    | { type: "quiz" | "notes"; documentId: string; locale?: string | undefined },
): Promise<string> {
  const input = "input" in request ? request.input : null;
  const exam = "exam" in request ? (request.exam ?? false) : false;
  const documentId = "documentId" in request ? request.documentId : null;
  const locale = "locale" in request ? request.locale : undefined;
  return started(() =>
    withUser(apiDb, userId, async (tx) => {
      // La langue de l'interface devient celle du compte : le worker s'adresse à l'élève dans
      // cette langue. Même transaction que le démarrage ; l'élève a le droit d'écrire ce champ.
      if (locale) {
        await tx
          .update(users)
          .set({ locale })
          .where(and(eq(users.id, userId), sql`${users.locale} is distinct from ${locale}`));
      }
      return tx.execute<{ id: string }>(
        sql`select studia_start_generation(${request.type}::generation_type, ${input}, ${exam}, ${documentId}::uuid) as id`,
      );
    }),
  );
}

/**
 * Message suivant de l'élève dans un exercice guidé par le tuteur (ADR-0009) : une génération
 * rattachée à la première, sans nouveau crédit. Mêmes refus que `startGeneration`, plus
 * `conversation_not_found` et `conversation_full`.
 */
export async function continueGeneration(
  apiDb: Db,
  userId: string,
  request: { conversationId: string; input: string },
): Promise<string> {
  return started(() =>
    withUser(apiDb, userId, (tx) =>
      tx.execute<{ id: string }>(
        sql`select studia_continue_generation(${request.conversationId}::uuid, ${request.input}) as id`,
      ),
    ),
  );
}

async function started(run: () => Promise<Array<{ id: string }>>): Promise<string> {
  try {
    const id = (await run())[0]?.id;
    if (!id) throw new Error("la fonction de démarrage n'a rien renvoyé");
    return id;
  } catch (err) {
    const code = START_ERRORS[sqlState(err) ?? ""];
    if (code) throw new GenerationStartError(code);
    throw err;
  }
}

/** La mise en file a échoué : la génération passe en échec et le crédit est rendu. */
export async function abandonGeneration(apiDb: Db, userId: string, id: string): Promise<boolean> {
  const rows = await withUser(apiDb, userId, (tx) =>
    tx.execute<{ abandoned: boolean }>(
      sql`select studia_abandon_generation(${id}::uuid) as abandoned`,
    ),
  );
  return rows[0]?.abandoned === true;
}

export interface ClaimedGeneration {
  id: string;
  userId: string;
  type: GenerationType;
  input: string | null;
  /** Premier tour de l'exercice guidé auquel ce message appartient ; null pour un premier tour. */
  conversationId: string | null;
  examMode: boolean;
  /** Document d'où part la génération (quiz) ; null pour un énoncé saisi. */
  documentId: string | null;
  /** Langue de l'élève (`users.locale`) : celle dans laquelle on s'adresse à lui. */
  locale: string;
}

/**
 * Le worker prend une génération en attente. Renvoie null si elle n'est plus en attente : un
 * job rejoué par la file ne déclenche pas un second appel au modèle.
 */
export async function claimGeneration(db: Db, id: string): Promise<ClaimedGeneration | null> {
  const [row] = await db
    .update(generations)
    .set({ status: "running" })
    .where(
      and(
        eq(generations.id, id),
        eq(generations.status, "queued"),
        // Compte supprimé entre la demande et le traitement : on n'appelle pas le modèle.
        sql`not exists (select 1 from ${users} u where u.id = ${generations.userId} and u.deleted_at is not null)`,
      ),
    )
    .returning({
      id: generations.id,
      userId: generations.userId,
      type: generations.type,
      input: generations.input,
      conversationId: generations.conversationId,
      examMode: generations.examMode,
      documentId: generations.documentId,
      locale: sql<string>`(select u.locale from ${users} u where u.id = ${generations.userId})`,
    });
  return row ?? null;
}

export interface ConversationTurn {
  /** Ce que l'élève a écrit : l'énoncé au premier tour, un message ensuite. */
  input: string;
  /** Résultat validé du tour (`generations.output`). */
  output: unknown;
}

/**
 * Tours aboutis d'un exercice guidé, du premier au dernier : ce que le worker renvoie au modèle
 * pour qu'il poursuive. Les tours en échec n'en font pas partie.
 */
export async function conversationTurns(
  db: Db,
  conversationId: string,
): Promise<ConversationTurn[]> {
  const rows = await db
    .select({ input: generations.input, output: generations.output })
    .from(generations)
    .where(
      and(
        sql`(${generations.id} = ${conversationId} or ${generations.conversationId} = ${conversationId})`,
        eq(generations.status, "succeeded"),
      ),
    )
    .orderBy(generations.createdAt, generations.id);
  return rows.map((r) => ({ input: r.input ?? "", output: r.output }));
}

export interface GenerationUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costMicroEur: number;
}

/** Fin normale : résultat validé, tokens et coût réels. Le crédit réservé reste dépensé. */
export async function completeGeneration(
  db: Db,
  id: string,
  result: GenerationUsage & { output: unknown; moderationFlags?: string[] },
): Promise<boolean> {
  const rows = await db
    .update(generations)
    .set({ ...result, status: "succeeded", finishedAt: sql`now()` })
    .where(and(eq(generations.id, id), eq(generations.status, "running")))
    .returning({ id: generations.id });
  return rows.length === 1;
}

export interface GenerationFailureRecord extends Partial<GenerationUsage> {
  error: string;
  /**
   * Faux quand l'élève a déjà reçu une partie de la réponse : le crédit reste dépensé, sinon
   * une réponse volontairement cassée à la fin donnerait des solutions gratuites.
   */
  refund?: boolean;
  /** Verdict de modération quand il a causé l'échec (ADR-0010) : `blocked:sexual`… */
  moderationFlags?: string[];
}

/**
 * Échec : la génération garde ce qu'elle a coûté (tokens déjà consommés) et, sauf `refund: false`,
 * l'élève récupère son crédit. Idempotent : un second appel ne rembourse pas deux fois.
 */
export async function failGeneration(
  db: Db,
  id: string,
  { refund = true, ...failure }: GenerationFailureRecord,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(generations)
      .set({ ...failure, status: "failed", finishedAt: sql`now()` })
      .where(and(eq(generations.id, id), sql`${generations.status} in ('queued', 'running')`))
      .returning({ id: generations.id });
    if (rows.length === 0) return false;
    if (!refund) return true;
    await tx.execute(sql`
      insert into ${creditLedger} (user_id, delta, reason, idempotency_key, generation_id)
      select l.user_id, -l.delta, 'refund', ${`refund:${id}`}, ${id}::uuid
        from ${creditLedger} l
       where l.idempotency_key = ${`reserve:${id}`}
      on conflict (idempotency_key) do nothing`);
    return true;
  });
}

/**
 * Générations restées en attente ou en cours trop longtemps (worker arrêté en plein travail) :
 * elles passent en échec (`timeout`) et le crédit réservé est rendu. Renvoie leurs identifiants,
 * pour prévenir les flux encore ouverts. Sans danger si plusieurs workers le font en même temps :
 * `failGeneration` ne clôt et ne rembourse qu'une fois.
 */
export async function failStaleGenerations(db: Db, olderThanMinutes = 15): Promise<string[]> {
  const stale = await db
    .select({ id: generations.id })
    .from(generations)
    .where(
      and(
        sql`${generations.status} in ('queued', 'running')`,
        sql`${generations.createdAt} < now() - make_interval(mins => ${olderThanMinutes})`,
      ),
    )
    .limit(500);
  const failed: string[] = [];
  for (const { id } of stale) {
    if (await failGeneration(db, id, { error: "timeout" })) failed.push(id);
  }
  return failed;
}

/** Pages rendues au plus : la limite de pages d'un PDF (ADR-0011). */
const MAX_PAGES = 300;

/**
 * Texte lu d'un document, page par page, pour une génération (rôle propriétaire, worker). Null si
 * le document n'est plus à cet élève, n'est pas lu ou a été supprimé depuis la demande.
 */
export async function documentPagesFor(
  db: Db,
  documentId: string,
  userId: string,
): Promise<string[] | null> {
  const [document] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.id, documentId),
        eq(documents.ownerId, userId),
        eq(documents.status, "ready"),
        isNull(documents.deletedAt),
      ),
    );
  if (!document) return null;
  const pages = await db
    .select({ pageIndex: documentPages.pageIndex, textMd: documentPages.textMd })
    .from(documentPages)
    .where(eq(documentPages.documentId, documentId))
    .orderBy(documentPages.pageIndex)
    .limit(MAX_PAGES);
  // Le rang dans le tableau est le rang de la page : une page absente donne un texte vide.
  const texts: string[] = [];
  for (const page of pages) {
    while (texts.length < page.pageIndex) texts.push("");
    texts.push(page.textMd ?? "");
  }
  return texts;
}

/** Une illustration du cours qu'une fiche peut citer (STU-101) : jamais une décoration. */
export interface CourseFigure {
  index: number;
  page: number;
  /** Courte description écrite par le modèle d'après la photo : donnée non fiable. */
  label: string;
}

/**
 * Illustrations d'un document de cet élève, hors décorations, dans l'ordre (rôle propriétaire,
 * worker). Vide si le document n'est plus à lui ou a été supprimé.
 */
export async function documentFiguresFor(
  db: Db,
  documentId: string,
  userId: string,
): Promise<CourseFigure[]> {
  return db
    .select({
      index: documentFigures.figureIndex,
      page: documentFigures.pageIndex,
      label: documentFigures.label,
    })
    .from(documentFigures)
    .innerJoin(documents, eq(documents.id, documentFigures.documentId))
    .where(
      and(
        eq(documentFigures.documentId, documentId),
        eq(documents.ownerId, userId),
        isNull(documents.deletedAt),
        eq(documentFigures.decorative, false),
      ),
    )
    .orderBy(documentFigures.figureIndex);
}
