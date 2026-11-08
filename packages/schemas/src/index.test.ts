import { describe, expect, it } from "vitest";
import { HealthResponse, SseEvent } from "./index.ts";

describe("HealthResponse", () => {
  it("accepte une réponse valide", () => {
    expect(HealthResponse.parse({ status: "ok", service: "api", version: "0.0.0" })).toBeTruthy();
  });

  it("refuse un statut inconnu", () => {
    expect(HealthResponse.safeParse({ status: "down", service: "api", version: "0" }).success).toBe(
      false,
    );
  });
});

describe("SseEvent", () => {
  it("discrimine sur le champ type", () => {
    const ev = SseEvent.parse({ type: "step", index: 0, markdown: "Étape 1" });
    expect(ev.type).toBe("step");
  });

  it("refuse un usage négatif", () => {
    const r = SseEvent.safeParse({
      type: "usage",
      inputTokens: -1,
      outputTokens: 0,
      cachedTokens: 0,
    });
    expect(r.success).toBe(false);
  });
});
