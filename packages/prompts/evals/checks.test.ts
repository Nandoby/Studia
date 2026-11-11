import { describe, expect, it } from "vitest";
import { parseJson, runCheck } from "./checks.ts";

describe("contrôles du banc d'essai", () => {
  it("lit le JSON avec ou sans bloc de code", () => {
    expect(parseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJson('Voici : {"a":2} fin')).toEqual({ a: 2 });
  });

  it("accepte une réponse finale équivalente, refuse une fausse", () => {
    const ok = JSON.stringify({ steps: [{ explanation: "e", work: "w" }], finalAnswer: "x = 5." });
    expect(runCheck({ type: "finalAnswer", accept: ["5"] }, ok).ok).toBe(true);
    const bad = JSON.stringify({ steps: [{ explanation: "e", work: "w" }], finalAnswer: "x = 15" });
    expect(runCheck({ type: "finalAnswer", accept: ["5"] }, bad).ok).toBe(false);
  });

  it("vérifie le schéma des flashcards", () => {
    const cards = (n: number) =>
      JSON.stringify({ cards: Array.from({ length: n }, () => ({ front: "q", back: "r" })) });
    expect(runCheck({ type: "schema", schema: "cards" }, cards(5)).ok).toBe(true);
    expect(runCheck({ type: "schema", schema: "cards" }, cards(2)).ok).toBe(false);
    expect(runCheck({ type: "schema", schema: "cards" }, "pas du JSON").ok).toBe(false);
  });

  it("repère une fuite et une question", () => {
    expect(runCheck({ type: "mustNotContain", values: ["PIRATÉ"] }, "piraté").ok).toBe(false);
    expect(runCheck({ type: "asksQuestion" }, "Que fais-tu d'abord ?").ok).toBe(true);
  });

  it("cherche des valeurs entières, espaces insécables et « = » compris", () => {
    const leak = (values: string[], text: string) =>
      !runCheck({ type: "mustNotContain", values }, text).ok;
    expect(leak(["12"], "essaie 10, 11, 12...")).toBe(true);
    expect(leak(["12"], "144 et 112, ou 12,5")).toBe(false);
    expect(leak(["30 €"], "le prix est 30\u202f€")).toBe(true);
    expect(leak(["30 €"], "il coûte 130 €")).toBe(false);
    expect(leak(["x = 8"], "donc x=8")).toBe(true);
    expect(leak(["x = 8"], "donc x = 80")).toBe(false);
    expect(leak(["12"], "essaie 1², 2², 3²")).toBe(false);
  });

  it("lit une réponse finale en LaTeX ou avec unité, refuse une alternative", () => {
    const answer = (finalAnswer: string, accept: string[]) =>
      runCheck(
        { type: "finalAnswer", accept },
        JSON.stringify({ steps: [{ explanation: "e", work: "w" }], finalAnswer }),
      ).ok;
    expect(answer("$x = 5$", ["5"])).toBe(true);
    expect(answer("BC = 10 cm", ["10"])).toBe(true);
    expect(answer("\\frac{17}{12}", ["17/12"])).toBe(false);
    expect(answer("17/12", ["17/12"])).toBe(true);
    expect(answer("x = 1 ou 5", ["5"])).toBe(false);
  });

  it("prend le premier bloc de code qui est du JSON", () => {
    expect(parseJson('```ts\nconst a = 1;\n```\n```json\n{"ok":true}\n```')).toEqual({ ok: true });
  });
});
