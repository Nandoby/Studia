import type { SseEvent } from "@studia/schemas";

/** Événement d'une génération, avec son identifiant de reprise (`Last-Event-ID`). */
export interface StoredEvent {
  id: string;
  event: SseEvent;
}

export interface SubscribeOptions {
  /** Identifiant du dernier événement reçu : la lecture reprend juste après. */
  after?: string | undefined;
  signal?: AbortSignal | undefined;
}

/**
 * Relais entre le worker, qui produit les événements d'une génération, et l'API, qui les
 * diffuse en SSE. Les événements restent en mémoire tampon dix minutes après le dernier :
 * un élève dont la connexion a sauté reprend où il en était.
 */
export interface GenerationEventBus {
  publish(generationId: string, event: SseEvent): Promise<string>;
  /** Événements encore en mémoire tampon après `after`, sans attendre les suivants. */
  backlog(generationId: string, after?: string): Promise<StoredEvent[]>;
  /** Rejoue les événements en attente puis suit les nouveaux, jusqu'à `done` ou `error`. */
  subscribe(generationId: string, options?: SubscribeOptions): AsyncGenerator<StoredEvent>;
  close(): Promise<void>;
}

/** Durée de vie de la mémoire tampon après le dernier événement (docs/ARCHITECTURE.md). */
export const BUFFER_TTL_SECONDS = 600;

// Bornes sous 2^64 : au-delà, Redis rejette l'identifiant.
const EVENT_ID = /^\d{1,17}-\d{1,10}$/;

/** Un `Last-Event-ID` vient du client : on ne le transmet à Redis que s'il a la bonne forme. */
export function isEventId(value: string): boolean {
  return EVENT_ID.test(value);
}

export function isTerminal(event: SseEvent): boolean {
  return event.type === "done" || event.type === "error";
}
