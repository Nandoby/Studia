import type { SseEvent } from "@studia/schemas";
import { describe, expect, it } from "vitest";
import {
  advance,
  applyEvent,
  emptySolution,
  hiddenReveal,
  nextAction,
  type Reveal,
  type SolutionState,
} from "./solution.ts";

const step = (index: number, markdown: string, work = ""): SseEvent => ({
  type: "step",
  index,
  markdown,
  work,
  kind: "step",
});
const answer = (index: number, markdown: string): SseEvent => ({
  type: "step",
  index,
  markdown,
  work: "",
  kind: "answer",
});

const after = (...events: SseEvent[]): SolutionState =>
  events.reduce(applyEvent, { ...emptySolution(), phase: "running" });

describe("applyEvent", () => {
  it("range les étapes, la réponse et la fin", () => {
    const state = after(
      step(0, "On isole x", "$3x = 15$"),
      step(1, "On divise par 3"),
      answer(2, "$x = 5$"),
      { type: "done" },
    );
    expect(state).toEqual({
      phase: "done",
      steps: [
        { explanation: "On isole x", work: "$3x = 15$" },
        { explanation: "On divise par 3", work: "" },
      ],
      answer: "$x = 5$",
      error: null,
    });
  });

  it("ne double pas une étape rejouée après une reconnexion", () => {
    const state = after(step(0, "A"), step(1, "B"), step(1, "B"), step(0, "A"));
    expect(state.steps.map((s) => s.explanation)).toEqual(["A", "B"]);
  });

  it("garde les étapes déjà reçues quand la génération échoue", () => {
    const state = after(step(0, "A"), { type: "error", code: "truncated", message: "" });
    expect(state).toMatchObject({ phase: "failed", error: "truncated" });
    expect(state.steps).toHaveLength(1);
  });

  it("ignore ce qui arrive après la fin", () => {
    const state = after({ type: "done" }, step(0, "A"), { type: "error", code: "x", message: "" });
    expect(state).toMatchObject({ phase: "done", steps: [], error: null });
  });
});

describe("révélation pas à pas", () => {
  const full = after(step(0, "On isole x", "$3x = 15$"), step(1, "On conclut"), answer(2, "5"), {
    type: "done",
  });

  it("donne la méthode, puis le calcul, puis l'étape suivante, puis la réponse", () => {
    const seen: string[] = [];
    let reveal: Reveal = hiddenReveal();
    for (let action = nextAction(full, reveal); action !== "none";) {
      seen.push(action);
      reveal = advance(full, reveal);
      action = nextAction(full, reveal);
    }
    // L'étape 2 n'a pas de calcul : on passe directement à la réponse.
    expect(seen).toEqual(["hint", "work", "hint", "answer"]);
    expect(reveal).toEqual({ shown: 2, work: false, answer: true });
  });

  it("ne montre rien tant que l'élève n'a rien demandé", () => {
    expect(hiddenReveal()).toEqual({ shown: 0, work: false, answer: false });
  });

  it("attend l'étape suivante tant que le modèle écrit", () => {
    const state = after(step(0, "A"));
    const reveal = advance(state, hiddenReveal());
    expect(nextAction(state, reveal)).toBe("wait");
    expect(advance(state, reveal)).toEqual(reveal);
  });

  it("attend la première étape au démarrage", () => {
    expect(nextAction({ ...emptySolution(), phase: "starting" }, hiddenReveal())).toBe("wait");
  });

  it("laisse voir les étapes reçues après un échec, sans rien promettre ensuite", () => {
    const state = after(step(0, "A"), { type: "error", code: "truncated", message: "" });
    expect(nextAction(state, hiddenReveal())).toBe("hint");
    expect(nextAction(state, advance(state, hiddenReveal()))).toBe("none");
  });

  it("ne propose rien avant qu'un exercice soit envoyé", () => {
    expect(nextAction(emptySolution(), hiddenReveal())).toBe("none");
  });
});
