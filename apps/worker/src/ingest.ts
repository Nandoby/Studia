import type { ClaimedDocument, DocumentIngestFailure } from "@studia/db";
import {
  costMicroEur,
  LlmError,
  parseTranscription,
  TRANSCRIBE_PROMPT,
  transcribeMessages,
  type LlmClient,
  type PageImage,
} from "@studia/prompts";
import { UPLOAD_TYPES } from "@studia/schemas";
import { StorageError, type ObjectStore } from "@studia/storage";
import { ImageError } from "./image.ts";

/** Accès à la base, injecté : les fonctions de `@studia/db` en production, un faux en test. */
export interface IngestStore {
  claim(id: string): Promise<ClaimedDocument | null>;
  complete(
    id: string,
    result: { attempt: string; pages: string[]; model: string; costMicroEur: number },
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
}

export interface IngestDeps {
  store: IngestStore;
  /** Null si le stockage n'est pas configuré : la lecture échoue proprement. */
  files: Pick<ObjectStore, "read"> | null;
  /** Null sans clé : la lecture échoue proprement, le document reste listé. */
  llm: LlmClient | null;
  prepareImage(source: Uint8Array): Promise<PageImage>;
  /** Durée maximale de l'appel au modèle ; au-delà il est annulé. */
  timeoutMs?: number;
}

export type IngestOutcome = "ready" | "failed" | "skipped";

/** Panne passagère (modèle saturé, stockage injoignable) : le job sera réessayé par la file. */
export class IngestRetry extends Error {
  override readonly name = "IngestRetry";
}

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

  let image: PageImage;
  try {
    const maxBytes = UPLOAD_TYPES[document.mime as keyof typeof UPLOAD_TYPES].maxBytes;
    image = await deps.prepareImage(await deps.files.read(document.storageKey, maxBytes));
  } catch (err) {
    if (err instanceof ImageError) return fail("unreadable");
    // Fichier disparu ou plus gros qu'au contrôle : inutile de réessayer.
    if (err instanceof StorageError && (err.status === 404 || err.status === 413)) {
      return fail("unreadable");
    }
    // Panne du stockage, ou du réseau avant toute réponse (erreur de `fetch`, délai dépassé).
    return retryOr("unavailable");
  }

  let result;
  try {
    result = await deps.llm.complete({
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

  const saved = await deps.store.complete(documentId, {
    attempt: document.attempt,
    pages: [page],
    ...spent,
  });
  log({
    documentId,
    outcome: saved ? "ready" : "skipped",
    prompt: TRANSCRIBE_PROMPT.version,
    ...spent,
  });
  return saved ? "ready" : "skipped";
}
