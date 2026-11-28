/**
 * Outils communs aux générations tirées d'un cours (quiz STU-030, fiche STU-027) : retrouver un
 * passage recopié par le modèle, repérer la reprise d'un exercice du document, lire le JSON
 * rendu. Le document est une donnée non fiable : rien de ce qu'écrit le modèle n'est attribué
 * au cours sans avoir été retrouvé dedans.
 */

/**
 * Espaces, apostrophes et casse unifiés : un passage recopié n'est pas refusé pour si peu.
 * `origin[i]` : position, dans le texte d'origine, du caractère qui a donné le i-ième caractère
 * normalisé. Sert à retrouver le passage tel qu'il est écrit dans le document.
 */
function normalized(text: string): { text: string; origin: number[] } {
  let out = "";
  const origin: number[] = [];
  let index = 0;
  for (const char of text) {
    const folded = /\s/.test(char)
      ? " "
      : char.normalize("NFKC").replaceAll(/[‘’ʼ]/g, "'").toLowerCase();
    for (const unit of folded) {
      // Suite d'espaces réduite à un seul, aucun en tête.
      if (unit === " " && (out === "" || out.endsWith(" "))) continue;
      out += unit;
      origin.push(index);
    }
    index += char.length;
  }
  const trimmed = out.trimEnd();
  return { text: trimmed, origin: origin.slice(0, trimmed.length) };
}
export const normalize = (text: string) => normalized(text).text;

/**
 * Le passage du document qui correspond à ce qu'a recopié le modèle, tel qu'il y est écrit ;
 * null s'il n'y est pas, ou s'il est plus court que `minLength`.
 */
export function findQuote(
  pages: readonly string[],
  quote: string,
  minLength: number,
): { page: number; quote: string } | null {
  const needle = normalize(quote);
  if (needle.length < minLength) return null;
  for (const [page, source] of pages.entries()) {
    const haystack = normalized(source);
    const at = haystack.text.indexOf(needle);
    if (at === -1) continue;
    const start = haystack.origin[at] as number;
    const last = haystack.origin[at + needle.length - 1] as number;
    const end = last + (String.fromCodePoint(source.codePointAt(last) ?? 0).length || 1);
    return { page, quote: source.slice(start, end).trim() };
  }
  return null;
}

/**
 * Notation des calculs unifiée, sans aucun espace : « (-8)+(-2) », « (-8) + (-2) » et
 * « \left(-8\right)+\left(-2\right) » sont le même calcul, comme « \frac{3}{4} » et « 3/4 »,
 * « 2 \times 3 » et « 2 × 3 », « 1,5 » et « 1.5 ».
 */
const compact = (text: string) =>
  normalize(text)
    .replaceAll(/\\(?:left|right)\b/g, "")
    .replaceAll(/\\[dt]frac\b/g, "\\frac")
    .replaceAll(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1/$2")
    .replaceAll(/\\(?:times|cdot)\b|[×·⋅]/g, "*")
    .replaceAll(/\\div\b|÷/g, "/")
    .replaceAll(/[−–]/g, "-")
    .replaceAll(/(\d),(\d)/g, "$1.$2")
    .replaceAll(/[{}]/g, "")
    .replaceAll(" ", "");

/** Formules d'un texte, entre $…$, \(…\) ou \[…\]. */
const formulasOf = (text: string) =>
  [...text.matchAll(/\$+([^$]+)\$+|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? "",
  );

/** Longueur à partir de laquelle un calcul ou une phrase retrouvé dans le document est une reprise. */
const REUSE_FORMULA_MIN = 5;
const REUSE_SENTENCE_MIN = 15;

/**
 * La question reprend-elle un exercice du document ? Les exercices déposés sont le travail de
 * l'élève : le quiz ne doit pas en donner les réponses, même si le modèle (ou un document piégé)
 * l'a fait. Sont tenus pour une reprise : l'énoncé entier, un calcul écrit entre $…$, ou une
 * phrase citée entre guillemets, s'ils figurent dans le document.
 */
export function reusesDocument(prompt: string, pages: readonly string[]): boolean {
  const document = compact(pages.join("\n"));
  const whole = compact(prompt);
  if (whole.length >= REUSE_FORMULA_MIN && document.includes(whole)) return true;
  // Un calcul suivi de son résultat (« $5 - (-7) = 12$ ») reprend l'exercice « $5 - (-7)$ » :
  // chaque membre d'une égalité est aussi comparé au document.
  const formulas = formulasOf(prompt).flatMap((raw) => {
    const formula = compact(raw);
    return [formula, ...formula.split("=")];
  });
  if (formulas.some((f) => f.length >= REUSE_FORMULA_MIN && document.includes(f))) return true;
  const quoted = [...prompt.matchAll(/[«"“]\s*([^»"”]+?)\s*[»"”]/g)].map((m) =>
    compact(m[1] ?? ""),
  );
  return quoted.some((q) => q.length >= REUSE_SENTENCE_MIN && document.includes(q));
}

/**
 * Le texte donne-t-il le résultat d'un calcul du document que le document ne donne pas ? Une
 * égalité dont un membre se trouve dans le document, mais pas l'égalité entière : c'est une
 * réponse calculée par le modèle. Un exemple résolu par le cours lui-même reste permis.
 */
export function solvesDocument(text: string, pages: readonly string[]): boolean {
  const document = compact(pages.join("\n"));
  return formulasOf(text).some((raw) => {
    const formula = compact(raw);
    if (!formula.includes("=") || document.includes(formula)) return false;
    return formula
      .split("=")
      .some((side) => side.length >= REUSE_FORMULA_MIN && document.includes(side));
  });
}

/** Premier objet JSON du texte : le modèle entoure parfois sa réponse d'un bloc de code. */
export function firstJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const LANGUAGES: Record<string, string> = { fr: "français", en: "anglais" };

/** Nom de la langue de l'élève (`users.locale`) pour la consigne ; français si inconnue. */
export function studentLanguage(locale: string): string {
  return (Object.hasOwn(LANGUAGES, locale) ? LANGUAGES[locale] : LANGUAGES.fr) as string;
}
