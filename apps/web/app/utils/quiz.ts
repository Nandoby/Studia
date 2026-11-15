import type { QuizQuestion } from "@studia/schemas";

// Quiz tiré d'un cours (STU-030, ADR-0013) : la correction se fait à l'écran, question par
// question. Le score n'est pas enregistré.

/** Réponse de l'élève : le rang de la proposition choisie, ou vrai / faux. */
export type QuizAnswer = number | boolean;

/** Délai entre deux lectures d'un quiz en préparation, et nombre de lectures avant d'abandonner. */
export const QUIZ_POLL_MS = 1500;
export const QUIZ_POLL_MAX = 120;

export const isCorrect = (question: QuizQuestion, answer: QuizAnswer | undefined) =>
  answer !== undefined && question.answer === answer;

/** Nombre de bonnes réponses. */
export const scoreOf = (
  questions: readonly QuizQuestion[],
  answers: readonly (QuizAnswer | undefined)[],
) => questions.filter((question, index) => isCorrect(question, answers[index])).length;

/** Ton du message de fin, selon le score. */
export function resultTone(score: number, total: number): "all" | "some" | "none" {
  if (total > 0 && score === total) return "all";
  return score === 0 ? "none" : "some";
}

/** Erreurs au lancement d'un quiz qui ont leur propre message (`quiz.startErrors`). */
const START_ERRORS = [
  "insufficient_credits",
  "too_many_active",
  "rate_limited",
  "document_not_ready",
] as const;
export type QuizStartError = (typeof START_ERRORS)[number] | "generic";
export const quizStartErrorOf = (code: string | undefined): QuizStartError =>
  START_ERRORS.find((known) => known === code) ?? "generic";

/** Échecs de préparation qui ont leur propre message (`quiz.failed`). `distress` est traité à part. */
const FAILURES = [
  "moderated",
  "document_unavailable",
  "document_too_long",
  "invalid_output",
] as const;
export type QuizFailure = (typeof FAILURES)[number] | "generic";
export const quizFailureOf = (code: string | null | undefined): QuizFailure =>
  FAILURES.find((known) => known === code) ?? "generic";

/**
 * Nom d'une proposition pour les lecteurs d'écran. Une proposition faite d'une seule formule n'a
 * pas de texte lisible une fois rendue : on donne sa source, sans les délimiteurs de formule.
 */
export const choiceLabel = (choice: string): string | undefined =>
  // Sans formule, le texte visible nomme déjà la proposition : rien à remplacer.
  /\$[^$]+\$/.test(choice) ? choice.replaceAll("$", "").replaceAll(/\s+/g, " ").trim() : undefined;
