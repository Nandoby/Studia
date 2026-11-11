import { describe, expect, it } from "vitest";
import {
  DEEP_DIFFICULTY_THRESHOLD,
  effortFor,
  MODELS,
  nextTier,
  routeModel,
  routeTier,
} from "./models.ts";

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

describe("routeTier", () => {
  it("donne le niveau correspondant au modèle choisi", () => {
    expect(routeTier({ task: "moderate" })).toBe("fast");
    expect(routeTier({ task: "tutor" })).toBe("default");
    expect(routeTier({ task: "quiz", deepMode: true })).toBe("deep");
  });
});

describe("nextTier", () => {
  it("monte d'un niveau après un échec", () => {
    expect(nextTier("fast")).toBe("default");
    expect(nextTier("default")).toBe("deep");
  });

  it("renvoie null quand il n'y a plus de niveau au-dessus", () => {
    expect(nextTier("deep")).toBeNull();
  });
});

describe("effortFor", () => {
  it("augmente la profondeur de réflexion avec le niveau", () => {
    expect(effortFor("fast")).toBe("low");
    expect(effortFor("default")).toBe("medium");
    expect(effortFor("deep")).toBe("high");
  });
});
