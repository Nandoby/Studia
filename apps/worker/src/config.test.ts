import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

const base = {
  NODE_ENV: "development",
  DATABASE_URL: "postgres://studia:pw@127.0.0.1:5432/studia",
  REDIS_URL: "redis://127.0.0.1:6379",
};

describe("loadConfig (worker)", () => {
  it("charge la base, Redis et la configuration IA", () => {
    expect(loadConfig({ ...base, ANTHROPIC_API_KEY: "cle", LLM_FORCE_TIER: "fast" })).toEqual({
      env: "development",
      databaseUrl: base.DATABASE_URL,
      redisUrl: base.REDIS_URL,
      llm: { provider: "anthropic", apiKey: "cle", forceTier: "fast" },
    });
  });

  it("démarre sans clé d'API : l'IA est indisponible", () => {
    expect(loadConfig(base).llm).toBeNull();
  });

  it("exige NODE_ENV, la base et Redis", () => {
    for (const key of ["NODE_ENV", "DATABASE_URL", "REDIS_URL"] as const) {
      expect(() => loadConfig({ ...base, [key]: undefined })).toThrow(/Configuration invalide/);
    }
  });

  it("refuse une clé d'API directe en production (ADR-0002)", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production", ANTHROPIC_API_KEY: "cle" })).toThrow(
      /production/,
    );
  });
});
