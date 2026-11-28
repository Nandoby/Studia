import {
  figureKey,
  MAX_FIGURES,
  type ClaimedDocument,
  type DocumentIngestFailure,
  type FigureRecord,
} from "@studia/db";
import {
  costMicroEur,
  FIGURES_PROMPT,
  figuresMessages,
  LlmError,
  parseFigures,
  parseTranscription,
  TRANSCRIBE_PROMPT,
  transcribeMessages,
  type LlmClient,
  type LlmResult,
  type LocatedFigure,
  type PageImage,
} from "@studia/prompts";
import { UPLOAD_TYPES } from "@studia/schemas";
import { StorageError, type ObjectStore } from "@studia/storage";
import { ImageError, type PreparedImage } from "./image.ts";

/** Accès à la base, injecté : les fonctions de `@studia/db` en production, un faux en test. */
export interface IngestStore {
  claim(id: string): Promise<ClaimedDocument | null>;
  /**
   * Texte lu et illustrations (STU-101) : `writeFigures` écrit leurs objets pendant que la ligne
   * est verrouillée ; s'il échoue, rien n'est enregistré et l'erreur remonte.
   */
  complete(
    id: string,
    result: {
      attempt: string;
      pages: string[];
      model: string;
      costMicroEur: number;
      figures?: FigureRecord[];
    },
    writeFigures?: () => Promise<void>,
  ): Promise<boolean>;
  fail(
    id: string,
    failure: {
      attempt: string;
      error: DocumentIngestFailure;
      model?: string;
      costMicroEur?: number;
    },
  ): Promise<boolean>;
  /**
   * Remplace le fichier stocké par sa copie nettoyée (STU-094) : `write` s'exécute pendant que
   * la ligne est verrouillée, et seulement si cette lecture est toujours la sienne.
   */
  replaceFile(
    id: string,
    file: { attempt: string; mime: string; bytes: number },
    write: () => Promise<void>,
  ): Promise<"replaced" | "stale" | "gone">;
}

export interface IngestDeps {
  store: IngestStore;
  /** Null si le stockage n'est pas configuré : la lecture échoue proprement. */
  files: Pick<ObjectStore, "read" | "write" | "delete"> | null;
  /** Null sans clé : la lecture échoue proprement, le document reste listé. */
  llm: LlmClient | null;
  prepareImage(source: Uint8Array): Promise<PreparedImage>;
  /** Découpe une illustration repérée dans la photo nettoyée (STU-101). */
  cropFigure(
    source: Uint8Array,
    box: LocatedFigure["box"],
  ): Promise<{ data: Uint8Array; width: number; height: number }>;
  /** Durée maximale de l'appel au modèle ; au-delà il est annulé. */
  timeoutMs?: number;
}

export type IngestOutcome = "ready" | "failed" | "skipped";

/** Panne passagère (modèle saturé, stockage injoignable) : le job sera réessayé par la file. */
export class IngestRetry extends Error {
  override readonly name = "IngestRetry";
}

/** Le repérage des illustrations tient en quelques lignes de JSON. */
const FIGURES_MAX_TOKENS = 3000;
const FIGURES_TIMEOUT_MS = 30_000;

/** Une page manuscrite dense tient largement dans cette limite, réflexion comprise. */
const MAX_TOKENS = 12_000;
const TIMEOUT_MS = 120_000;
const IMAGE_MIMES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp"]);

const log = (fields: Record<string, unknown>) =>
  console.log(JSON.stringify({ level: "info", job: "ingest", ...fields }));

/**
 * Lecture d'un document reçu (STU-018) : la photo est préparée, recopiée par le modèle en
 * Markdown, puis enregistrée comme page du document. Gratuit pour l'élève ; le coût est noté
 * sur le document. `lastAttempt` : la file ne réessaiera plus, une panne devient un échec.
 */
export async function processIngest(
  deps: IngestDeps,
  documentId: string,
  lastAttempt = true,
): Promise<IngestOutcome> {
  const document = await deps.store.claim(documentId);
  // Supprimé entre-temps, jamais reçu, ou déjà lu : rien à faire.
  if (!document) return "skipped";

  const fail = async (
    error: DocumentIngestFailure,
    spent?: { model: string; costMicroEur: number },
  ): Promise<IngestOutcome> => {
    await deps.store.fail(documentId, { attempt: document.attempt, error, ...spent });
    // Jamais le contenu ni le titre du document dans les journaux : seulement de quoi le suivre.
    log({ documentId, outcome: "failed", error });
    return "failed";
  };
  const retryOr = (error: DocumentIngestFailure) => {
    if (!lastAttempt) throw new IngestRetry(error);
    return fail(error);
  };

  // Les PDF arrivent avec leur propre ticket : découpage en pages par le worker Python.
  if (!IMAGE_MIMES.has(document.mime)) return fail("unsupported");
  if (!deps.files || !deps.llm) return retryOr("unavailable");

  const files = deps.files;
  /**
   * Fichier inutilisable : il ne sera jamais lu, et l'original garderait ses métadonnées
   * jusqu'à la purge. Effacé une fois l'échec enregistré par ce worker (STU-094).
   */
  const discardUnreadable = async (): Promise<IngestOutcome> => {
    const recorded = await deps.store.fail(documentId, {
      attempt: document.attempt,
      error: "unreadable",
    });
    log({ documentId, outcome: "failed", error: "unreadable" });
    if (recorded) {
      await files.delete(document.storageKey).catch(() => {
        log({ documentId, warning: "metadata_retained" });
      });
    }
    return "failed";
  };
  const maxBytes = UPLOAD_TYPES[document.mime as keyof typeof UPLOAD_TYPES].maxBytes;
  let prepared: PreparedImage;
  try {
    prepared = await deps.prepareImage(await files.read(document.storageKey, maxBytes));
  } catch (err) {
    if (err instanceof ImageError) return discardUnreadable();
    // Fichier disparu ou plus gros qu'au contrôle : inutile de réessayer.
    if (err instanceof StorageError && (err.status === 404 || err.status === 413)) {
      return discardUnreadable();
    }
    // Panne du stockage, ou du réseau avant toute réponse (erreur de `fetch`, délai dépassé).
    return retryOr("unavailable");
  }

  // STU-094 : la photo déposée est remplacée par sa copie sans métadonnées (position GPS,
  // appareil, date) avant tout appel au modèle. Une copie qui dépasserait la limite de dépôt ne
  // pourrait plus être relue : on garde alors la copie réduite.
  const kept = prepared.stored.data.byteLength <= maxBytes ? prepared.stored : prepared.model;
  let replaced;
  try {
    replaced = await deps.store.replaceFile(
      documentId,
      { attempt: document.attempt, mime: kept.mime, bytes: kept.data.byteLength },
      () => files.write(document.storageKey, kept.data, { mime: kept.mime }),
    );
  } catch {
    // Au dernier essai, l'original reste en place avec ses métadonnées jusqu'à la purge.
    if (lastAttempt) log({ documentId, warning: "metadata_retained" });
    return retryOr("unavailable");
  }
  // Supprimé entre-temps, ou repris par une lecture plus récente : rien n'a été écrit.
  if (replaced !== "replaced") {
    log({ documentId, outcome: "skipped" });
    return "skipped";
  }
  const image: PageImage = prepared.model;

  // Illustrations (STU-101), en parallèle de la lecture : un échec ici n'empêche jamais la lecture.
  const llm = deps.llm;
  const locating = llm
    .complete({
      task: "locate_figures",
      system: FIGURES_PROMPT.system,
      messages: figuresMessages(image),
      maxTokens: FIGURES_MAX_TOKENS,
      signal: AbortSignal.timeout(Math.min(deps.timeoutMs ?? TIMEOUT_MS, FIGURES_TIMEOUT_MS)),
    })
    .catch(() => null);

  let result;
  try {
    result = await llm.complete({
      task: "transcribe",
      system: TRANSCRIBE_PROMPT.system,
      messages: transcribeMessages(image),
      maxTokens: MAX_TOKENS,
      signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof LlmError && (err.retryable || err.kind === "aborted")) {
      return retryOr("unavailable");
    }
    if (err instanceof LlmError) return fail("unavailable");
    // Erreur inattendue : le document ne doit pas rester « en cours » sans personne pour le finir.
    return retryOr("unavailable");
  }

  const spent = { model: result.model, costMicroEur: costMicroEur(result.tier, result.usage) };
  if (result.stopReason === "refusal") return fail("unreadable", spent);
  // Texte coupé : une page incomplète passerait pour le cours entier.
  if (result.stopReason === "max_tokens") return fail("too_long", spent);
  const page = parseTranscription(result.text);
  if (!page) return fail("unreadable", spent);

  const located = await locating;
  if (located) spent.costMicroEur += costMicroEur(located.tier, located.usage);
  const figures = await cropFigures(deps, kept.data, located);
  const base = { attempt: document.attempt, pages: [page], ...spent };
  const key = (n: number) => figureKey(document.ownerId, documentId, n);
  /** Rangs au-delà de ceux écrits : restes d'une lecture précédente, effacés aussi. */
  const clearFrom = (first: number) =>
    inBatches(
      Array.from({ length: Math.max(0, MAX_FIGURES - first + 1) }, (_, i) => first + i),
      (n) => files.delete(key(n)),
    );
  const write = async () => {
    await inBatches(figures, (f) =>
      files.write(key(f.record.figureIndex), f.data, { mime: "image/jpeg" }),
    );
    await clearFrom(figures.length + 1);
  };
  let saved: boolean;
  try {
    saved = await deps.store.complete(
      documentId,
      { ...base, figures: figures.map((f) => f.record) },
      write,
    );
  } catch {
    // Stockage en panne pendant l'écriture des illustrations : le texte lu reste enregistré,
    // sans elles, et les objets déjà écrits sont effacés (aucune ligne ne les référence).
    log({ documentId, warning: "figures_not_saved" });
    await clearFrom(1).catch(() => log({ documentId, warning: "figures_not_cleared" }));
    saved = await deps.store.complete(documentId, base);
  }
  log({
    documentId,
    outcome: saved ? "ready" : "skipped",
    prompt: TRANSCRIBE_PROMPT.version,
    figures: figures.length,
    ...spent,
  });
  return saved ? "ready" : "skipped";
}

/** Appels au stockage par lots de 5 : la ligne du document reste verrouillée pendant ce temps. */
async function inBatches<T>(items: readonly T[], run: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += 5) await Promise.all(items.slice(i, i + 5).map(run));
}

/**
 * Illustrations repérées, découpées une à une dans la photo nettoyée. Une réponse illisible, une
 * zone impossible à découper : ignorées, la lecture continue sans elles.
 */
async function cropFigures(
  deps: IngestDeps,
  source: Uint8Array,
  located: LlmResult | null,
): Promise<{ record: FigureRecord; data: Uint8Array }[]> {
  if (!located || located.stopReason !== "end") return [];
  const zones = parseFigures(located.text) ?? [];
  const figures: { record: FigureRecord; data: Uint8Array }[] = [];
  for (const zone of zones) {
    try {
      const crop = await deps.cropFigure(source, zone.box);
      figures.push({
        data: crop.data,
        record: {
          figureIndex: figures.length + 1,
          pageIndex: 0,
          label: zone.label,
          decorative: zone.decorative,
          width: crop.width,
          height: crop.height,
        },
      });
    } catch {
      // Zone impossible à découper : les autres restent.
    }
  }
  return figures;
}
