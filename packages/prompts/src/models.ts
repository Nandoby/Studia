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
  | "classify"
  | "moderate"
  | "extract_cards"
  | "solution"
  | "tutor"
  | "notes"
  | "quiz"
  | "summary"
  /** Lecture d'une photo de cours ou d'un PDF scanné (STU-018). */
  | "transcribe"
  /** Repérage des illustrations d'une photo de cours (STU-101) : le modèle rapide y est meilleur. */
  | "locate_figures";

const FAST_TASKS: ReadonlySet<Task> = new Set([
  "classify",
  "moderate",
  "extract_cards",
  "locate_figures",
]);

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

/**
 * Prix publics d'Anthropic en dollars par million de jetons (relevé du 2026-11-11). Sert au
 * suivi interne du coût d'une génération, pas à la facturation : à revoir avec les prix Bedrock.
 */
const USD_PER_MTOK: Record<ModelTier, { input: number; output: number; cacheRead: number }> = {
  fast: { input: 0.1, output: 0.5, cacheRead: 0.01 },
  default: { input: 2, output: 10, cacheRead: 0.1 },
  deep: { input: 4, output: 20, cacheRead: 0.2 },
};
/** Écriture en cache : 1,25 fois le prix d'entrée. */
const CACHE_WRITE_FACTOR = 1.25;
/** Taux de change fixe, suffisant pour un ordre de grandeur. */
const EUR_PER_USD = 0.92;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** Coût estimé d'un appel, en millionièmes d'euro (arrondi au supérieur). */
export function costMicroEur(tier: ModelTier, usage: TokenUsage): number {
  const price = USD_PER_MTOK[tier];
  const usd =
    usage.inputTokens * price.input +
    usage.outputTokens * price.output +
    usage.cacheReadTokens * price.cacheRead +
    usage.cacheWriteTokens * price.input * CACHE_WRITE_FACTOR;
  // jetons × ($ / million de jetons) = millionièmes de dollar.
  return Math.ceil(usd * EUR_PER_USD);
}
