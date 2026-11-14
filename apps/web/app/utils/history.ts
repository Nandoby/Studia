import type { ExerciseDetail } from "@studia/schemas";

/**
 * Reconstruit l'écran d'un exercice à partir de l'historique (STU-086) : après un rechargement de
 * la page, ou depuis la liste des derniers exercices.
 */

/** Une explication rouverte : tout est affiché, l'élève l'a déjà parcourue ou vient la relire. */
export function solutionFromDetail(detail: ExerciseDetail): {
  solution: SolutionState;
  reveal: Reveal;
} {
  if (detail.solution) {
    const steps = detail.solution.steps.map((s) => ({ explanation: s.explanation, work: s.work }));
    return {
      solution: { phase: "done", steps, answer: detail.solution.finalAnswer, error: null },
      reveal: { shown: steps.length, work: true, answer: true },
    };
  }
  // Encore en cours : on reprend le flux depuis le début, l'élève avance à son rythme.
  if (detail.pending) {
    return { solution: { ...emptySolution(), phase: "starting" }, reveal: hiddenReveal() };
  }
  return {
    solution: { ...emptySolution(), phase: "failed", error: detail.error ?? "interrupted" },
    reveal: hiddenReveal(),
  };
}

/** Le fil d'un exercice guidé rouvert, prêt à être poursuivi s'il n'est pas terminé. */
export function tutorFromDetail(detail: ExerciseDetail): TutorState {
  const messages: TutorMessage[] = [];
  for (const turn of detail.turns) {
    if (turn.input) messages.push({ from: "student", text: turn.input });
    messages.push({ from: "tutor", text: turn.reply });
  }
  const solved = detail.turns.at(-1)?.solved === true;
  if (solved) return { phase: "solved", messages, unsent: null, error: null };
  if (detail.pending) return { phase: "waiting", messages, unsent: null, error: null };
  // Premier tour jamais abouti : rien à poursuivre.
  if (messages.length === 0) {
    return { phase: "failed", messages, unsent: null, error: detail.error ?? "interrupted" };
  }
  return { phase: "ready", messages, unsent: null, error: null };
}
