import { describe, expect, it } from "vitest";
import { MODELS } from "@studia/prompts";
import { QUEUES, modelForGeneration } from "./queues.ts";

describe("modelForGeneration", () => {
  it("utilise le modèle rapide pour extraire les cartes d'un deck", () => {
    expect(modelForGeneration("deck")).toBe(MODELS.fast);
  });

  it("utilise le modèle par défaut pour des notes", () => {
    expect(modelForGeneration("notes")).toBe(MODELS.default);
  });

  it("escalade une solution difficile", () => {
    expect(modelForGeneration("solution", { difficulty: 0.95 })).toBe(MODELS.deep);
  });
});

describe("QUEUES", () => {
  it("expose des noms de files uniques", () => {
    const names = Object.values(QUEUES);
    expect(new Set(names).size).toBe(names.length);
  });
});
