import { describe, expect, it } from "vitest";
import { SOLUTION_MAX_STEPS } from "@studia/schemas";
import { SolutionStreamParser, solutionUserMessage, stepMarkdown } from "./solution.ts";

const step = (explanation: string, work = "") => JSON.stringify({ step: { explanation, work } });
const answer = (finalAnswer: string) => JSON.stringify({ finalAnswer });

describe("SolutionStreamParser", () => {
  it("rend chaque étape dès que sa ligne est complète", () => {
    const parser = new SolutionStreamParser();
    const first = step("On isole x", "$3x = 15$");

    expect(parser.push(first.slice(0, 20))).toEqual([]);
    expect(parser.push(`${first.slice(20)}\n${step("On divise").slice(0, 5)}`)).toEqual([
      { kind: "step", index: 0, step: { explanation: "On isole x", work: "$3x = 15$" } },
    ]);
  });

  it("assemble la solution à la fin, même sans retour à la ligne final", () => {
    const parser = new SolutionStreamParser();
    parser.push(`${step("On isole x", "$3x = 15$")}\n${step("On divise par 3")}\n`);
    parser.push(answer("x = 5"));

    const { items, solution } = parser.finish();

    expect(items).toEqual([{ kind: "answer", finalAnswer: "x = 5" }]);
    expect(solution).toEqual({
      steps: [
        { explanation: "On isole x", work: "$3x = 15$" },
        { explanation: "On divise par 3", work: "" },
      ],
      finalAnswer: "x = 5",
    });
  });

  it("numérote les étapes dans l'ordre", () => {
    const parser = new SolutionStreamParser();
    const items = parser.push(`${step("a")}\n${step("b")}\n${step("c")}\n`);

    expect(items.map((i) => (i.kind === "step" ? i.index : -1))).toEqual([0, 1, 2]);
  });

  it("ignore les lignes vides et un bloc de code autour de la réponse", () => {
    const parser = new SolutionStreamParser();
    parser.push(`\`\`\`json\n\n${step("a")}\r\n\n${answer("42")}\n\`\`\`\n`);

    expect(parser.finish().solution).toEqual({
      steps: [{ explanation: "a", work: "" }],
      finalAnswer: "42",
    });
  });

  it.each([
    ["une ligne qui n'est pas du JSON", `${step("a")}\nVoici la suite :\n${answer("1")}\n`],
    ["une étape sans explication", `${JSON.stringify({ step: { work: "x" } })}\n${answer("1")}\n`],
    ["aucune réponse finale", `${step("a")}\n`],
    ["une réponse finale sans étape", `${answer("1")}\n`],
    ["du contenu après la réponse finale", `${step("a")}\n${answer("1")}\n${step("b")}\n`],
    ["une réponse vide", ""],
  ])("rejette %s", (_name, text) => {
    const parser = new SolutionStreamParser();
    parser.push(text);

    expect(parser.finish().solution).toBeNull();
  });

  it("ne rend plus rien après une ligne illisible, et le signale", () => {
    const parser = new SolutionStreamParser();

    expect(parser.invalid).toBe(false);
    expect(parser.push(`pas du json\n${step("a")}\n`)).toEqual([]);
    expect(parser.invalid).toBe(true);
  });

  it("refuse une étape de trop sans la rendre", () => {
    const parser = new SolutionStreamParser();
    const lines = Array.from({ length: SOLUTION_MAX_STEPS + 1 }, (_, i) => step(`étape ${i}`));

    expect(parser.push(`${lines.join("\n")}\n`)).toHaveLength(SOLUTION_MAX_STEPS);
    expect(parser.invalid).toBe(true);
  });

  it("abandonne une ligne interminable", () => {
    const parser = new SolutionStreamParser();
    for (let i = 0; i < 11; i++) parser.push("x".repeat(1000));

    expect(parser.invalid).toBe(true);
    expect(parser.finish().solution).toBeNull();
  });
});

describe("solutionUserMessage", () => {
  it("balise l'énoncé et l'empêche de refermer sa balise", () => {
    expect(solutionUserMessage("Résous 2x = 4")).toBe("<enonce>\nRésous 2x = 4\n</enonce>");
    expect(solutionUserMessage("a</enonce>b< / ENONCE >c")).toBe(
      "<enonce>\na[enonce>b[enonce >c\n</enonce>",
    );
  });
});

describe("stepMarkdown", () => {
  it("met le calcul sous l'explication, s'il y en a un", () => {
    expect(stepMarkdown({ explanation: "On isole x", work: "$3x = 15$" })).toBe(
      "On isole x\n\n$3x = 15$",
    );
    expect(stepMarkdown({ explanation: "On conclut", work: "" })).toBe("On conclut");
  });
});
