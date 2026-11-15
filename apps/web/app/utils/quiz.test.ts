import type { QuizQuestion } from "@studia/schemas";
import { describe, expect, it } from "vitest";
import {
  choiceLabel,
  isCorrect,
  quizFailureOf,
  quizStartErrorOf,
  resultTone,
  scoreOf,
} from "./quiz.ts";

const base = {
  prompt: "?",
  explanation: "…",
  source: { page: 0, quote: "une phrase entière du cours" },
};
const mcq: QuizQuestion = { kind: "mcq", ...base, choices: ["a", "b", "c"], answer: 2 };
const tf: QuizQuestion = { kind: "true_false", ...base, answer: false };

describe("quiz à l'écran (STU-030)", () => {
  it("corrige un QCM et un vrai/faux, sans confondre 0 et faux", () => {
    expect(isCorrect(mcq, 2)).toBe(true);
    expect(isCorrect(mcq, 0)).toBe(false);
    expect(isCorrect(mcq, undefined)).toBe(false);
    expect(isCorrect(tf, false)).toBe(true);
    expect(isCorrect(tf, true)).toBe(false);
    expect(isCorrect(tf, 0)).toBe(false);
    expect(isCorrect({ ...mcq, answer: 0 }, false)).toBe(false);
  });

  it("compte les bonnes réponses, une question sans réponse comptant pour fausse", () => {
    expect(scoreOf([mcq, tf, mcq], [2, false, 1])).toBe(2);
    expect(scoreOf([mcq, tf], [2])).toBe(1);
    expect(scoreOf([], [])).toBe(0);
  });

  it("choisit le ton du message de fin", () => {
    expect(resultTone(5, 5)).toBe("all");
    expect(resultTone(3, 5)).toBe("some");
    expect(resultTone(0, 5)).toBe("none");
    expect(resultTone(0, 0)).toBe("none");
  });

  it("ramène tout code inconnu au message général", () => {
    expect(quizStartErrorOf("insufficient_credits")).toBe("insufficient_credits");
    expect(quizStartErrorOf("document_not_ready")).toBe("document_not_ready");
    expect(quizStartErrorOf("queue_unavailable")).toBe("generic");
    expect(quizStartErrorOf(undefined)).toBe("generic");
    expect(quizFailureOf("moderated")).toBe("moderated");
    expect(quizFailureOf("invalid_output")).toBe("invalid_output");
    expect(quizFailureOf("llm_unavailable")).toBe("generic");
    expect(quizFailureOf(null)).toBe("generic");
  });

  it("nomme une proposition, même quand elle n'est qu'une formule", () => {
    expect(choiceLabel("$a^2 + b^2$")).toBe("a^2 + b^2");
    expect(choiceLabel("La somme  $a + b$ des côtés")).toBe("La somme a + b des côtés");
    // Sans formule, le texte affiché suffit : pas de nom de remplacement.
    expect(choiceLabel("Coûte 5 $ ou plus")).toBeUndefined();
    expect(choiceLabel("la chlorophylle")).toBeUndefined();
  });
});
