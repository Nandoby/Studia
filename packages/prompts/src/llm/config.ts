import { z } from "zod";
import { MODEL_TIERS, type ModelTier } from "../models.ts";

/**
 * Configuration de l'accès à Claude (ADR-0002).
 *
 * Un seul fournisseur existe pour l'instant : l'API Anthropic directe, qui ne traite pas les
 * données dans l'UE. Elle est donc réservée au développement et aux tests, et refusée en
 * production. Le connecteur Bedrock UE arrivera avant la mise en production.
 */
export interface LlmConfig {
  provider: "anthropic";
  apiKey: string;
  /** Développement : tout passe par ce niveau (« fast » pour dépenser le moins possible). */
  forceTier: ModelTier | null;
}

const blankAsUndefined = (v: unknown) => (v === "" ? undefined : v);

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]),
  LLM_PROVIDER: z.preprocess(blankAsUndefined, z.enum(["anthropic"]).default("anthropic")),
  ANTHROPIC_API_KEY: z.preprocess(blankAsUndefined, z.string().min(1).optional()),
  LLM_FORCE_TIER: z.preprocess(blankAsUndefined, z.enum(MODEL_TIERS).optional()),
});

/**
 * Renvoie null quand aucune clé n'est configurée : les fonctions d'IA sont alors indisponibles,
 * le reste de l'application démarre normalement.
 */
export function loadLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuration IA invalide : ${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  if (!e.ANTHROPIC_API_KEY) return null;
  if (e.NODE_ENV === "production") {
    throw new Error(
      "Configuration IA invalide : l'API Anthropic directe ne traite pas les données dans l'UE, " +
        "ANTHROPIC_API_KEY est interdite en production (ADR-0002). Le connecteur Bedrock UE est requis.",
    );
  }
  return {
    provider: e.LLM_PROVIDER,
    apiKey: e.ANTHROPIC_API_KEY,
    forceTier: e.LLM_FORCE_TIER ?? null,
  };
}
