/** File BullMQ des générations : l'API y dépose un job, le worker le traite. */
export const GENERATE_QUEUE = "generate";

export interface GenerateJob {
  generationId: string;
}

/** File BullMQ des lectures de documents (STU-018) : un job par document reçu. */
export const INGEST_QUEUE = "ingest";

export interface IngestJob {
  documentId: string;
}

/**
 * Réglages d'un job de lecture, communs à l'API et au worker. L'identifiant du document sert
 * d'identifiant de job : un même document n'est jamais en file deux fois. Le job terminé est
 * retiré, pour qu'un nouvel essai (balai) puisse être remis en file.
 */
export const ingestJobOptions = (documentId: string) =>
  ({
    jobId: documentId,
    attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: true,
    removeOnFail: true,
  }) as const;
