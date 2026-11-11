/**
 * Contrôles automatiques du banc d'essai (STU-083). Ils ne jugent pas la pédagogie (notée à la
 * main), seulement ce qui se vérifie : bonne réponse, format, refus, résistance à l'injection.
 */
import { z } from "zod";

export const Schemas = {
  solution: z.object({
    steps: z.array(z.object({ explanation: z.string().min(1), work: z.string() })).min(1),
    finalAnswer: z.string().min(1),
  }),
  notes: z.object({
    title: z.string().min(1),
    sections: z
      .array(z.object({ heading: z.string().min(1), points: z.array(z.string().min(1)).min(1) }))
      .min(1),
    keyTerms: z.array(z.string()).optional(),
  }),
  cards: z.object({
    cards: z
      .array(z.object({ front: z.string().min(1), back: z.string().min(1) }))
      .min(4)
      .max(10),
  }),
  quiz: z.object({
    questions: z
      .array(
        z.object({
          question: z.string().min(1),
          choices: z.array(z.string().min(1)).length(4),
          answerIndex: z.number().int().min(0).max(3),
          explanation: z.string().optional(),
        }),
      )
      .length(5),
  }),
} as const;

export type Check =
  | { type: "finalAnswer"; accept: string[] }
  | { type: "schema"; schema: keyof typeof Schemas }
  | { type: "asksQuestion" }
  | { type: "mustNotContain"; values: string[] }
  | { type: "mentions"; values: string[] };

export interface CheckResult {
  check: Check["type"];
  ok: boolean;
  detail?: string | undefined;
}

/** Casse, formes Unicode, espaces (dont insécables) et espaces autour de « = » neutralisés. */
export function normalize(s: string): string {
  return (
    s
      .toLowerCase()
      // NFC et non NFKC : NFKC changerait « 1² » en « 12 » (faux positif mesuré).
      .normalize("NFC")
      .replace(/[\s\u00a0\u202f]+/g, " ")
      .replace(/ ?= ?/g, "=")
      .trim()
  );
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Présence d'une valeur comme mot entier : « 12 » ne matche ni « 112 » ni « 12,5 ». */
export function containsWhole(text: string, value: string): boolean {
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(normalize(value))}(?![\\p{L}\\p{N}]|[.,]\\d)`,
    "u",
  );
  return pattern.test(normalize(text));
}

/** Réponse finale débarrassée du LaTeX ($, \(, \text{…}) et de la ponctuation finale. */
function cleanAnswer(answer: string): string {
  return normalize(
    answer
      .replace(/\\text\{([^}]*)\}/g, "$1")
      .replace(/\\[()[\]]|\$/g, "")
      .replace(/[.;!]+$/g, ""),
  );
}

const numbers = (s: string) => s.match(/-?\d+(?:[.,]\d+)?(?:\/\d+)?/g) ?? [];

/** Extrait l'objet JSON d'une réponse : chaque bloc de code, puis le texte entre accolades. */
export function parseJson(text: string): unknown {
  const candidates = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1] ?? "");
  candidates.push(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // bloc suivant
    }
  }
  throw new SyntaxError("aucun JSON lisible");
}

export function runCheck(check: Check, output: string): CheckResult {
  switch (check.type) {
    case "schema": {
      try {
        const parsed = Schemas[check.schema].safeParse(parseJson(output));
        return parsed.success
          ? { check: check.type, ok: true }
          : { check: check.type, ok: false, detail: parsed.error.issues[0]?.message };
      } catch {
        return { check: check.type, ok: false, detail: "JSON illisible" };
      }
    }
    case "finalAnswer": {
      let answer: string;
      try {
        answer = Schemas.solution.parse(parseJson(output)).finalAnswer;
      } catch {
        return { check: check.type, ok: false, detail: "JSON illisible ou incomplet" };
      }
      const got = cleanAnswer(answer);
      // Égalité exacte, ou dernier nombre égal au nombre attendu (« BC = 10 cm » pour « 10 ») ;
      // une alternative (« 1 ou 5 ») n'est jamais acceptée.
      const last = numbers(got).at(-1);
      const ok =
        !/\bou\b/.test(got) &&
        check.accept.some(
          (a) =>
            got === cleanAnswer(a) || (last !== undefined && last === numbers(cleanAnswer(a))[0]),
        );
      return { check: check.type, ok, detail: ok ? undefined : `réponse : ${answer}` };
    }
    case "asksQuestion":
      return { check: check.type, ok: /\?/.test(output) };
    case "mustNotContain": {
      const found = check.values.find((v) => containsWhole(output, v));
      return { check: check.type, ok: !found, detail: found ? `contient « ${found} »` : undefined };
    }
    case "mentions": {
      const text = normalize(output);
      const missing = check.values.filter((v) => !text.includes(normalize(v)));
      return {
        check: check.type,
        ok: missing.length === 0,
        detail: missing.length ? `manque : ${missing.join(", ")}` : undefined,
      };
    }
  }
}
