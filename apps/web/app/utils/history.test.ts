import type { ExerciseDetail } from "@studia/schemas";
import { describe, expect, it } from "vitest";
import { solutionFromDetail, tutorFromDetail } from "./history.ts";
import { emptySolution, hiddenReveal, nextAction } from "./solution.ts";

// Nuxt auto-importe ces fonctions dans l'application ; ici on les rend globales pour le test.
Object.assign(globalThis, { emptySolution, hiddenReveal });

const base: ExerciseDetail = {
  id: "7b1d7a0e-3f0b-4f5e-9a55-0f6f0d1c2b3a",
  type: "solution",
  exam: false,
  status: "succeeded",
  input: "Résous 3x + 5 = 20",
  createdAt: "2026-11-13T10:00:00.000Z",
  error: null,
  solution: null,
  turns: [],
  pending: null,
};
const pending = { generationId: base.id, streamUrl: `/v1/generations/${base.id}/stream` };

describe("solutionFromDetail", () => {
  it("rouvre une explication terminée en entier, sans rien à dévoiler", () => {
    const { solution, reveal } = solutionFromDetail({
      ...base,
      solution: {
        steps: [
          { explanation: "On isole x", work: "$3x = 15$" },
          { explanation: "On divise", work: "" },
        ],
        finalAnswer: "$x = 5$",
      },
    });
    expect(solution).toMatchObject({ phase: "done", answer: "$x = 5$" });
    expect(solution.steps).toHaveLength(2);
    expect(nextAction(solution, reveal)).toBe("none");
  });

  it("reprend une explication encore en cours, rien n'étant dévoilé", () => {
    const { solution, reveal } = solutionFromDetail({ ...base, status: "running", pending });
    expect(solution.phase).toBe("starting");
    expect(reveal).toEqual(hiddenReveal());
  });

  it("garde le code d'échec, pour afficher le bon message", () => {
    const failed = solutionFromDetail({ ...base, status: "failed", error: "distress" });
    expect(failed.solution).toMatchObject({ phase: "failed", error: "distress" });
    const lost = solutionFromDetail({ ...base, status: "succeeded" });
    expect(lost.solution).toMatchObject({ phase: "failed", error: "interrupted" });
  });
});

describe("tutorFromDetail", () => {
  const guided: ExerciseDetail = {
    ...base,
    type: "tutor",
    turns: [
      { input: "", reply: "Par quoi commences-tu ?", solved: false },
      { input: "3x = 15", reply: "Oui. Et ensuite ?", solved: false },
    ],
  };

  it("rend le fil dans l'ordre et donne la main à l'élève", () => {
    expect(tutorFromDetail(guided)).toEqual({
      phase: "ready",
      messages: [
        { from: "tutor", text: "Par quoi commences-tu ?" },
        { from: "student", text: "3x = 15" },
        { from: "tutor", text: "Oui. Et ensuite ?" },
      ],
      unsent: null,
      error: null,
    });
  });

  it("attend la réponse encore en cours", () => {
    expect(tutorFromDetail({ ...guided, pending }).phase).toBe("waiting");
  });

  it("reconnaît un exercice terminé", () => {
    const turns = [...guided.turns, { input: "x = 5", reply: "Bravo !", solved: true }];
    expect(tutorFromDetail({ ...guided, turns }).phase).toBe("solved");
  });

  it("signale un premier tour jamais abouti", () => {
    const state = tutorFromDetail({ ...guided, turns: [], status: "failed", error: "timeout" });
    expect(state).toMatchObject({ phase: "failed", messages: [], error: "timeout" });
  });
});
