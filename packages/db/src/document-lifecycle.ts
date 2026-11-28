import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { withUser, type Db } from "./client.ts";
import { documentFigures, documentPages, documents } from "./schema/index.ts";

/**
 * Clés de stockage d'un document (STU-016, ADR-0011). Le navigateur n'écrit que dans la zone
 * d'arrivée ; le fichier contrôlé est copié à sa place définitive, hors de sa portée.
 */
export const incomingKey = (ownerId: string, documentId: string) =>
  `incoming/${ownerId}/${documentId}`;
export const documentKey = (ownerId: string, documentId: string) =>
  `documents/${ownerId}/${documentId}`;

/** Au plus autant d'illustrations par document (STU-101) : borne aussi leur effacement. */
export const MAX_FIGURES = 30;
/** Clé d'une illustration découpée dans la photo du cours, rang à partir de 1 (STU-101). */
export const figureKey = (ownerId: string, documentId: string, figureIndex: number) =>
  `${documentKey(ownerId, documentId)}/figures/${figureIndex}`;

/** Une illustration repérée et découpée par le worker, telle qu'enregistrée (STU-101). */
export interface FigureRecord {
  figureIndex: number;
  pageIndex: number;
  label: string;
  decorative: boolean;
  width: number;
  height: number;
}

/**
 * Enregistre un fichier reçu et contrôlé (fonction SQL `studia_confirm_upload`, sous la RLS de
 * l'élève). Faux si le document n'est pas à lui, a déjà été confirmé, ou si le type et la
 * taille ne sont pas acceptés.
 */
export async function confirmUpload(
  apiDb: Db,
  userId: string,
  file: { documentId: string; mime: string; bytes: number },
): Promise<boolean> {
  const rows = await withUser(apiDb, userId, (tx) =>
    tx.execute<{ ok: boolean }>(
      sql`select studia_confirm_upload(${file.documentId}::uuid, ${file.mime}, ${file.bytes}::bigint) as ok`,
    ),
  );
  return rows[0]?.ok === true;
}

// Lecture d'un document par le worker (STU-018). Rôle propriétaire : l'élève ne peut écrire
// ni le statut ni les pages.

export interface ClaimedDocument {
  id: string;
  ownerId: string;
  kind: string;
  mime: string;
  storageKey: string;
  /**
   * Jeton de cette prise en charge. Si le même document est repris entre-temps (job rejoué,
   * balai), seul le dernier preneur peut enregistrer un résultat ou un échec.
   */
  attempt: string;
}

/** Codes d'échec d'une lecture, stockés dans `documents.error` et traduits côté site. */
export type DocumentIngestFailure = "unreadable" | "too_long" | "unsupported" | "unavailable";

/** Une lecture « en cours » depuis plus longtemps que ça est considérée comme perdue. */
export const INGEST_STALE_MINUTES = 15;

/**
 * Prend en charge la lecture d'un document reçu. Null s'il n'existe plus, n'a pas été reçu, ou
 * a déjà été lu. Un document resté « en cours » peut être repris (nouvel essai du même travail).
 */
export async function claimDocumentIngest(db: Db, id: string): Promise<ClaimedDocument | null> {
  const [row] = await db
    .update(documents)
    .set({ status: "processing", error: null, ingestStartedAt: sql`now()` })
    .where(
      and(
        eq(documents.id, id),
        isNotNull(documents.storageKey),
        isNotNull(documents.mime),
        isNull(documents.deletedAt),
        inArray(documents.status, ["uploaded", "processing"]),
      ),
    )
    .returning({
      id: documents.id,
      ownerId: documents.ownerId,
      kind: documents.kind,
      mime: documents.mime,
      storageKey: documents.storageKey,
      // En texte : la précision à la microseconde ne survit pas à un passage par `Date`.
      attempt: sql<string>`${documents.ingestStartedAt}::text`,
    });
  return row ? { ...row, mime: row.mime as string, storageKey: row.storageKey as string } : null;
}

/** La ligne est encore celle de cette prise en charge : en cours, non supprimée, même jeton. */
const stillMine = (id: string, attempt: string) =>
  and(
    eq(documents.id, id),
    eq(documents.status, "processing"),
    isNull(documents.deletedAt),
    sql`${documents.ingestStartedAt} = ${attempt}::timestamptz`,
  );

/**
 * Remplace le fichier stocké par sa copie sans métadonnées (STU-094) : `write` écrit l'objet
 * pendant que la ligne est verrouillée, puis type et taille suivent. Une suppression par l'API
 * attend ce verrou pour effacer la ligne, puis efface l'objet une seconde fois : une copie écrite
 * ici ne peut donc pas survivre au document. Si `write` échoue, rien n'est enregistré.
 * `stale` : document repris par une autre lecture ; `gone` : supprimé. Rien n'est écrit alors.
 */
export function replaceDocumentFile(
  db: Db,
  id: string,
  file: { attempt: string; mime: string; bytes: number },
  write: () => Promise<void>,
): Promise<"replaced" | "stale" | "gone"> {
  return db.transaction(async (tx) => {
    const [mine] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(stillMine(id, file.attempt))
      .for("update");
    if (!mine) {
      const [alive] = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.id, id), isNull(documents.deletedAt)));
      return alive ? "stale" : "gone";
    }
    await write();
    await tx
      .update(documents)
      .set({ mime: file.mime, bytes: file.bytes })
      .where(eq(documents.id, id));
    return "replaced";
  });
}

/**
 * Enregistre le texte lu, page par page, et rend le document utilisable. Faux si le document a
 * été supprimé ou n'est plus en cours de lecture : rien n'est alors écrit.
 *
 * Illustrations (STU-101) : `writeFigures` écrit leurs objets pendant que la ligne est verrouillée
 * par la mise à jour, puis elles sont enregistrées. Une suppression par l'API attend ce verrou et
 * efface ensuite les objets : aucune illustration ne survit au document. Si `writeFigures` échoue,
 * rien n'est enregistré et l'erreur remonte.
 */
export function completeDocumentIngest(
  db: Db,
  id: string,
  result: {
    attempt: string;
    pages: string[];
    model: string;
    costMicroEur: number;
    figures?: FigureRecord[];
  },
  writeFigures?: () => Promise<void>,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(documents)
      .set({
        status: "ready",
        error: null,
        pageCount: result.pages.length,
        ingestModel: result.model,
        ingestCostMicroEur: result.costMicroEur,
        ingestStartedAt: null,
      })
      .where(stillMine(id, result.attempt))
      .returning({ id: documents.id });
    if (updated.length === 0) return false;
    const figures = (result.figures ?? []).slice(0, MAX_FIGURES);
    if (figures.length > 0) await writeFigures?.();
    await tx.delete(documentFigures).where(eq(documentFigures.documentId, id));
    if (figures.length > 0) {
      await tx.insert(documentFigures).values(figures.map((f) => ({ ...f, documentId: id })));
    }
    await tx.delete(documentPages).where(eq(documentPages.documentId, id));
    if (result.pages.length > 0) {
      await tx
        .insert(documentPages)
        .values(result.pages.map((textMd, pageIndex) => ({ documentId: id, pageIndex, textMd })));
    }
    return true;
  });
}

/** Lecture en échec : le document reste listé, avec un motif. Le coût déjà engagé est noté. */
export async function failDocumentIngest(
  db: Db,
  id: string,
  failure: { attempt: string; error: DocumentIngestFailure; model?: string; costMicroEur?: number },
): Promise<boolean> {
  const rows = await db
    .update(documents)
    .set({
      status: "failed",
      error: failure.error,
      ingestStartedAt: null,
      ...(failure.model ? { ingestModel: failure.model } : {}),
      ...(failure.costMicroEur !== undefined ? { ingestCostMicroEur: failure.costMicroEur } : {}),
    })
    .where(stillMine(id, failure.attempt))
    .returning({ id: documents.id });
  return rows.length > 0;
}

/**
 * Balai : les lectures bloquées (worker arrêté en plein travail) passent en échec, et les images
 * reçues mais jamais mises en file (file indisponible au moment du dépôt) sont renvoyées pour
 * être remises en file.
 */
export async function sweepDocumentIngests(db: Db): Promise<{ failed: number; waiting: string[] }> {
  const failed = await db
    .update(documents)
    .set({ status: "failed", error: "unavailable", ingestStartedAt: null })
    .where(
      and(
        eq(documents.status, "processing"),
        // Sans date de début (ne devrait pas arriver), la lecture est tenue pour perdue aussi.
        sql`coalesce(${documents.ingestStartedAt}, '-infinity') < now() - make_interval(mins => ${INGEST_STALE_MINUTES})`,
      ),
    )
    .returning({ id: documents.id });
  const waiting = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.status, "uploaded"),
        eq(documents.kind, "image"),
        isNotNull(documents.storageKey),
        isNull(documents.deletedAt),
        sql`${documents.createdAt} < now() - interval '2 minutes'`,
      ),
    )
    .orderBy(documents.createdAt)
    .limit(100);
  return { failed: failed.length, waiting: waiting.map((row) => row.id) };
}
