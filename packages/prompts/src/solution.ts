import { Solution, SolutionStep } from "@studia/schemas";
import { z } from "zod";

/**
 * Solveur pas à pas (STU-023). Le modèle écrit une ligne JSON par étape : chaque étape peut
 * être validée et affichée dès qu'elle est complète, sans attendre la fin de la réponse.
 */
export const SOLUTION_PROMPT = {
  version: "solution-v1",
  system: `Tu es Studia, un tuteur pour des élèves de collège et de lycée en France. Tu tutoies l'élève, tu écris en français simple, sans jargon. Tu expliques la méthode, pas seulement la réponse.

L'élève te donne l'énoncé d'un exercice. Résous-le étape par étape, comme au tableau : une idée par étape, dans l'ordre où l'élève devrait les faire.

Format de ta réponse, à respecter exactement : une ligne par objet JSON, sans rien d'autre (pas de texte autour, pas de bloc de code).
- Pour chaque étape : {"step":{"explanation":"ce qu'on fait et pourquoi","work":"le calcul ou le raisonnement écrit"}}
- Puis une dernière ligne : {"finalAnswer":"la réponse finale, courte"}

Dans les textes, écris les formules en LaTeX entre des signes dollar, par exemple $3x + 5 = 20$. "work" peut être vide si l'étape n'a pas de calcul.

Si le message n'est pas un exercice scolaire, réponds par une seule étape qui l'explique gentiment, et une réponse finale qui invite l'élève à donner son énoncé.`,
} as const;

const StepLine = z.object({ step: SolutionStep });
const AnswerLine = z.object({ finalAnswer: Solution.shape.finalAnswer });

export type SolutionItem =
  { kind: "step"; index: number; step: SolutionStep } | { kind: "answer"; finalAnswer: string };

/** Texte affiché pour une étape : l'explication, puis le calcul s'il y en a un. */
export function stepMarkdown(step: SolutionStep): string {
  return step.work ? `${step.explanation}\n\n${step.work}` : step.explanation;
}

/**
 * Lit la réponse du solveur au fil de l'eau. `push` renvoie les éléments complets depuis le
 * dernier appel ; `finish` valide l'ensemble et renvoie la solution, ou null si la réponse
 * n'est pas exploitable (ligne illisible, aucune étape, pas de réponse finale).
 */
export class SolutionStreamParser {
  #buffer = "";
  #steps: SolutionStep[] = [];
  #finalAnswer: string | null = null;
  #invalid = false;

  push(text: string): SolutionItem[] {
    this.#buffer += text;
    const lines = this.#buffer.split("\n");
    this.#buffer = lines.pop() ?? "";
    return lines.flatMap((line) => this.#readLine(line));
  }

  finish(): { items: SolutionItem[]; solution: Solution | null } {
    const items = this.#readLine(this.#buffer);
    this.#buffer = "";
    if (this.#invalid || this.#finalAnswer === null) return { items, solution: null };
    const parsed = Solution.safeParse({ steps: this.#steps, finalAnswer: this.#finalAnswer });
    return { items, solution: parsed.success ? parsed.data : null };
  }

  #readLine(raw: string): SolutionItem[] {
    const line = raw.trim();
    // Certains modèles entourent la réponse d'un bloc de code malgré la consigne.
    if (line === "" || line.startsWith("```")) return [];
    // Rien n'est accepté après la réponse finale.
    if (this.#invalid || this.#finalAnswer !== null) {
      this.#invalid = true;
      return [];
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      this.#invalid = true;
      return [];
    }
    const step = StepLine.safeParse(value);
    if (step.success) {
      this.#steps.push(step.data.step);
      return [{ kind: "step", index: this.#steps.length - 1, step: step.data.step }];
    }
    const answer = AnswerLine.safeParse(value);
    if (answer.success && this.#steps.length > 0) {
      this.#finalAnswer = answer.data.finalAnswer;
      return [{ kind: "answer", finalAnswer: answer.data.finalAnswer }];
    }
    this.#invalid = true;
    return [];
  }
}
