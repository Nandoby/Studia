import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

describe("loadConfig", () => {
  it("utilise 3001 par défaut", () => {
    expect(loadConfig({}).port).toBe(3001);
  });

  it("traite une valeur vide comme absente", () => {
    expect(loadConfig({ API_PORT: "" }).port).toBe(3001);
  });

  it("lit un port numérique", () => {
    expect(loadConfig({ API_PORT: "3999" }).port).toBe(3999);
  });

  it("refuse une valeur non numérique", () => {
    expect(() => loadConfig({ API_PORT: "abc" })).toThrow(/Configuration invalide/);
  });

  it("refuse un port hors plage", () => {
    expect(() => loadConfig({ API_PORT: "70000" })).toThrow(/Configuration invalide/);
  });
});
