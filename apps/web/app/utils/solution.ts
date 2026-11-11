import type { SseEvent } from "@studia/schemas";

/**
 * État d'une explication pas à pas côté site (STU-023). Deux choses distinctes :
 * ce que le serveur a déjà envoyé (`SolutionState`) et ce que l'élève a choisi de voir
 * (`Reveal`). Les étapes arrivent d'un coup ou presque ; l'élève, lui, avance à son rythme.
 */
export interface SolutionStepView {
  /** La méthode : ce qu'on fait et pourquoi. */
  explanation: string;
  /** Le calcul, vide si l'étape n'en a pas. */
  work: string;
}

export interface SolutionState {
  phase: "idle" | "starting" | "running" | "done" | "failed";
  steps: SolutionStepView[];
  answer: string | null;
  /** Code d'erreur stable (API ou flux), traduit par la page. */
  error: string | null;
}

export const emptySolution = (): SolutionState => ({
  phase: "idle",
  steps: [],
  answer: null,
  error: null,
});

/** Intègre un événement du flux. Idempotent : une reconnexion peut rejouer des étapes. */
export function applyEvent(state: SolutionState, event: SseEvent): SolutionState {
  if (state.phase === "done" || state.phase === "failed") return state;
  switch (event.type) {
    case "status":
      return { ...state, phase: "running" };
    case "step": {
      if (event.kind === "answer") return { ...state, phase: "running", answer: event.markdown };
      const steps = [...state.steps];
      steps[event.index] = { explanation: event.markdown, work: event.work };
      return { ...state, phase: "running", steps };
    }
    case "done":
      return { ...state, phase: "done" };
    case "error":
      return { ...state, phase: "failed", error: event.code };
    default:
      return state;
  }
}

export interface Reveal {
  /** Nombre d'étapes dont la méthode est visible. */
  shown: number;
  /** Le calcul de la dernière étape visible est affiché. */
  work: boolean;
  answer: boolean;
}

export const hiddenReveal = (): Reveal => ({ shown: 0, work: false, answer: false });

/**
 * Ce que le bouton principal propose : un indice (la méthode de l'étape suivante), le calcul
 * de l'étape en cours, la réponse finale, une attente (le modèle écrit encore) ou rien.
 */
export type NextAction = "hint" | "work" | "answer" | "wait" | "none";

export function nextAction(state: SolutionState, reveal: Reveal): NextAction {
  const current = state.steps[reveal.shown - 1];
  if (current && current.work !== "" && !reveal.work) return "work";
  if (state.steps[reveal.shown]) return "hint";
  if (state.phase === "starting" || state.phase === "running") return "wait";
  if (state.phase === "done" && state.answer !== null && !reveal.answer) return "answer";
  return "none";
}

export function advance(state: SolutionState, reveal: Reveal): Reveal {
  switch (nextAction(state, reveal)) {
    case "hint":
      return { shown: reveal.shown + 1, work: false, answer: false };
    case "work":
      return { ...reveal, work: true };
    case "answer":
      return { ...reveal, answer: true };
    default:
      return reveal;
  }
}
