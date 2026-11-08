/**
 * Seul endroit du dépôt où figurent les identifiants de modèles (règle CLAUDE.md).
 * Le routage complet (score de difficulté, escalade sur échec) arrive avec STU-021.
 */
export const MODELS = {
  fast: "claude-haiku-5-5",
  default: "claude-sonnet-5-5",
  deep: "claude-opus-5-5",
} as const;

export type ModelTier = keyof typeof MODELS;
export type ModelId = (typeof MODELS)[ModelTier];

export type Task =
  "classify" | "moderate" | "extract_cards" | "solution" | "tutor" | "notes" | "quiz" | "summary";

const FAST_TASKS: ReadonlySet<Task> = new Set(["classify", "moderate", "extract_cards"]);

export interface RouteInput {
  task: Task;
  /** Score 0..1 estimé par le classifieur (Haiku). */
  difficulty?: number;
  /** L'élève a choisi le mode « Approfondi ». */
  deepMode?: boolean;
}

export const DEEP_DIFFICULTY_THRESHOLD = 0.8;

export function routeModel({ task, difficulty = 0, deepMode = false }: RouteInput): ModelId {
  if (FAST_TASKS.has(task)) return MODELS.fast;
  if (deepMode || difficulty >= DEEP_DIFFICULTY_THRESHOLD) return MODELS.deep;
  return MODELS.default;
}
