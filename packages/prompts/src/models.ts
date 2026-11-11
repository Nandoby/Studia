/**
 * Seul endroit du dépôt où figurent les identifiants de modèles (règle CLAUDE.md).
 * Les identifiants Bedrock (profils UE, ADR-0002) s'ajouteront ici avec le connecteur de
 * production.
 */
export const MODELS = {
  fast: "claude-haiku-5-5",
  default: "claude-sonnet-5-5",
  deep: "claude-opus-5-5",
} as const;

export type ModelTier = keyof typeof MODELS;
export type ModelId = (typeof MODELS)[ModelTier];

export const MODEL_TIERS = ["fast", "default", "deep"] as const satisfies readonly ModelTier[];

export type Task =
  "classify" | "moderate" | "extract_cards" | "solution" | "tutor" | "notes" | "quiz" | "summary";

const FAST_TASKS: ReadonlySet<Task> = new Set(["classify", "moderate", "extract_cards"]);

export interface RouteInput {
  task: Task;
  /** Score 0..1 estimé par le classifieur (Haiku). */
  difficulty?: number | undefined;
  /** L'élève a choisi le mode « Approfondi ». */
  deepMode?: boolean | undefined;
}

export const DEEP_DIFFICULTY_THRESHOLD = 0.8;

export function routeTier({ task, difficulty = 0, deepMode = false }: RouteInput): ModelTier {
  if (FAST_TASKS.has(task)) return "fast";
  if (deepMode || difficulty >= DEEP_DIFFICULTY_THRESHOLD) return "deep";
  return "default";
}

export function routeModel(input: RouteInput): ModelId {
  return MODELS[routeTier(input)];
}

/**
 * Escalade sur échec (sortie rejetée par Zod, réponse tronquée) : le niveau au-dessus, ou null
 * s'il n'y en a plus. L'appelant décide de relancer ; un refus du modèle ne s'escalade pas.
 */
export function nextTier(tier: ModelTier): ModelTier | null {
  return MODEL_TIERS[MODEL_TIERS.indexOf(tier) + 1] ?? null;
}

export type Effort = "low" | "medium" | "high";

/**
 * Profondeur de réflexion demandée au modèle : c'est le principal levier de coût et de délai.
 * Le tri reste au plus bas ; le niveau approfondi est celui où l'on paie pour la rigueur.
 */
export function effortFor(tier: ModelTier): Effort {
  if (tier === "fast") return "low";
  return tier === "deep" ? "high" : "medium";
}
