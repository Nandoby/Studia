import { describe, expect, it } from "vitest";
import { loadLlmConfig } from "./config.ts";

const dev = { NODE_ENV: "development", ANTHROPIC_API_KEY: "cle-de-test" };

describe("loadLlmConfig", () => {
  it("utilise l'API directe en développement", () => {
    expect(loadLlmConfig(dev)).toEqual({
      provider: "anthropic",
      apiKey: "cle-de-test",
      forceTier: null,
    });
  });

  it("renvoie null sans clé : l'IA est indisponible, le reste démarre", () => {
    expect(loadLlmConfig({ NODE_ENV: "development" })).toBeNull();
    expect(loadLlmConfig({ NODE_ENV: "test", ANTHROPIC_API_KEY: "" })).toBeNull();
    expect(loadLlmConfig({ NODE_ENV: "production" })).toBeNull();
  });

  it("refuse l'API directe en production (ADR-0002)", () => {
    expect(() => loadLlmConfig({ ...dev, NODE_ENV: "production" })).toThrow(/production/);
  });

  it("n'écrit pas la clé dans le message d'erreur", () => {
    expect(() => loadLlmConfig({ ...dev, NODE_ENV: "production" })).not.toThrow(/cle-de-test/);
  });

  it("accepte un niveau forcé pour dépenser moins en développement", () => {
    expect(loadLlmConfig({ ...dev, LLM_FORCE_TIER: "fast" })?.forceTier).toBe("fast");
    expect(loadLlmConfig({ ...dev, LLM_FORCE_TIER: "" })?.forceTier).toBeNull();
  });

  it("rejette un niveau ou un fournisseur inconnu", () => {
    expect(() => loadLlmConfig({ ...dev, LLM_FORCE_TIER: "turbo" })).toThrow(/invalide/);
    expect(() => loadLlmConfig({ ...dev, LLM_PROVIDER: "openai" })).toThrow(/invalide/);
  });

  it("exige NODE_ENV", () => {
    expect(() => loadLlmConfig({ ANTHROPIC_API_KEY: "cle-de-test" })).toThrow(/invalide/);
  });
});
