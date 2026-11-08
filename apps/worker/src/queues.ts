import { routeModel, type ModelId, type Task } from "@studia/prompts";
import type { GenerationType } from "@studia/schemas";

/** Noms des files BullMQ (voir docs/ARCHITECTURE.md). */
export const QUEUES = {
  ingest: "ingest",
  generate: "generate",
  moderation: "moderation",
  retentionPurge: "retention-purge",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

const TASK_BY_GENERATION: Record<GenerationType, Task> = {
  solution: "solution",
  tutor: "tutor",
  notes: "notes",
  deck: "extract_cards",
  quiz: "quiz",
  summary: "summary",
};

export function modelForGeneration(
  type: GenerationType,
  opts: { difficulty?: number; deepMode?: boolean } = {},
): ModelId {
  return routeModel({ task: TASK_BY_GENERATION[type], ...opts });
}
