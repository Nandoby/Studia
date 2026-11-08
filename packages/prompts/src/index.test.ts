import { describe, expect, it } from "vitest";
import { DEEP_DIFFICULTY_THRESHOLD, MODELS, routeModel } from "./index.ts";

describe("routeModel", () => {
  it("envoie les tâches de tri vers le modèle rapide", () => {
    expect(routeModel({ task: "classify" })).toBe(MODELS.fast);
    expect(routeModel({ task: "extract_cards", deepMode: true })).toBe(MODELS.fast);
  });

  it("utilise le modèle par défaut pour une solution ordinaire", () => {
    expect(routeModel({ task: "solution", difficulty: 0.3 })).toBe(MODELS.default);
  });

  it("escalade vers le modèle approfondi au-delà du seuil de difficulté", () => {
    expect(routeModel({ task: "solution", difficulty: DEEP_DIFFICULTY_THRESHOLD })).toBe(
      MODELS.deep,
    );
  });

  it("escalade quand l'élève choisit le mode Approfondi", () => {
    expect(routeModel({ task: "notes", deepMode: true })).toBe(MODELS.deep);
  });
});
