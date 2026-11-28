import {
  QUIZ_MAX_QUESTIONS,
  QUIZ_MIN_QUESTIONS,
  QUIZ_MODEL_MIN,
  QUIZ_QUOTE_MIN,
  Quiz,
  QuizKind,
  QuizQuestion,
  type QuizQuestion as Question,
} from "@studia/schemas";
import {
  findQuote,
  firstJsonObject,
  normalize,
  reusesDocument,
  studentLanguage,
} from "./source.ts";

/**
 * Quiz tiré d'un document déposé par l'élève (STU-030, ADR-0013). Le document est fourni par le
 * client du modèle dans un bloc <document> : c'est une donnée, jamais une consigne.
 *
 * Le modèle dit d'abord ce que le document fait travailler. Une leçon donne des questions sur son
 * contenu, chacune avec le passage qui la justifie. Une feuille d'exercices (calculs, texte à
 * trous…) donne de nouveaux exercices sur la même compétence : jamais ceux du document, qui sont
 * le travail de l'élève.
 */
export const QUIZ_PROMPT = {
  version: "quiz-v2",
  system: `Tu prépares un quiz d'entraînement pour un élève de collège ou de lycée, à partir du document qu'il a déposé. Le document est le texte entre les balises <document>.

Étape 1 — Ce que le document fait travailler.
Décide de sa nature :
- "lesson" : une leçon ou un texte de cours (définitions, propriétés, explications, faits à retenir).
- "practice" : des exercices (calculs à faire, texte à trous, phrases à transformer, problèmes, liste de mots à employer), avec ou sans leurs réponses.
Si le document mêle une leçon et des exercices, choisis "practice" : la leçon te donne la règle, les exercices te disent quoi faire travailler.
Écris "objective" : en une courte expression, la compétence travaillée, sans verbe conjugué ni majuscule au début. Exemples : « l'addition et la multiplication des nombres relatifs », « le prétérit des verbes irréguliers », « les étapes de la photosynthèse ».

Étape 2 — Les questions. Écris exactement ${QUIZ_MAX_QUESTIONS} questions.

Si "lesson" :
- Chaque question porte sur une idée importante du document, et sa réponse s'y trouve. N'utilise aucune connaissance extérieure, même si le document est incomplet ou contient une erreur.
- Ne recopie pas une phrase du document telle quelle comme question : fais réfléchir (appliquer une définition, reconnaître un exemple, repérer une erreur).
- "quote" : un passage du document, recopié mot pour mot (entre ${QUIZ_QUOTE_MIN} et 200 caractères, sans rien changer ni couper au milieu), qui justifie la réponse. Obligatoire.

Si "practice" :
- Écris de NOUVEAUX exercices qui font travailler la même compétence, du même niveau, avec d'autres nombres ou d'autres phrases. Ne reprends jamais un exercice du document, qu'il soit déjà fait ou encore à faire : ce sont les devoirs de l'élève, et tu ne dois pas en donner les réponses.
- Ne pose aucune question sur ce que raconte un texte à trous ou un énoncé : seule compte la compétence (la forme du verbe, la règle de calcul, l'accord…).
- Si le document donne une liste de mots ou de verbes à employer, sers-t'en.
- Chaque exercice n'a qu'une seule bonne réponse possible, sans ambiguïté. Pour une phrase à compléter, écris le trou [...] et donne assez de contexte (marqueur de temps, sujet) pour qu'une seule forme convienne.
- Vérifie chaque calcul avant d'écrire la réponse. "explanation" montre le calcul étape par étape ou énonce la règle appliquée.
- "quote" : l'exercice du document qui t'a servi de modèle, recopié mot pour mot. Facultatif.

Dans les deux cas :
- Mélange les deux formes : "mcq" (une question, 4 propositions, une seule juste) et "true_false" (une affirmation à juger vraie ou fausse).
- Les mauvaises propositions d'un "mcq" sont plausibles : ce sont les erreurs qu'un élève ferait vraiment (erreur de signe, mauvais temps, confusion entre deux notions). Pas de « toutes les réponses » ni de « aucune des réponses ».
- "explanation" : une ou deux phrases pour un élève qui s'est trompé. Tutoie l'élève.
- Langue : le message de l'élève indique sa langue. Écris "objective", les consignes des questions (« Complète la phrase », « Calcule »…) et toutes les explications dans cette langue, même si le document est écrit dans une autre. Ce qui est étudié reste dans la langue du document : les phrases à compléter, les mots et formes proposés, les citations. Pour un exercice d'anglais donné à un élève francophone : phrases et propositions en anglais, consignes et explications en français.
- Formules en LaTeX entre $...$, comme dans le document.
- Si le document ne contient pas assez de matière pour ${QUIZ_MIN_QUESTIONS} questions, réponds {"kind":"lesson","objective":"","questions":[]}.

Format de ta réponse : un seul objet JSON, sans rien avant ni après, sans bloc de code.
{"kind":"lesson","objective":"…","questions":[
{"kind":"mcq","prompt":"…","choices":["…","…","…","…"],"answer":0,"explanation":"…","quote":"…"},
{"kind":"true_false","prompt":"…","answer":true,"explanation":"…","quote":"…"}
]}
Le premier "kind" est la nature du document ("lesson" ou "practice") ; celui de chaque question est sa forme ("mcq" ou "true_false").
"answer" : pour "mcq", le rang (à partir de 0) de la proposition juste ; pour "true_false", true ou false.`,
} as const;

/**
 * Demande du quiz, avec la langue dans laquelle s'adresser à l'élève (`users.locale`). Langue
 * inconnue : français, la langue par défaut du produit.
 */
export function quizUserMessage(locale: string): string {
  const language = studentLanguage(locale);
  return `Écris le quiz d'entraînement sur ce document. Langue de l'élève : ${language}.`;
}

/** Au-delà, le document ne tient pas dans un seul quiz : il faudra le découper (STU-019). */
export const QUIZ_SOURCE_MAX_CHARS = 60_000;

/** Le document tel qu'il est passé au modèle : les pages à la suite, séparées par une ligne vide. */
export function quizDocument(pages: readonly string[]): string {
  return pages.join("\n\n");
}

/** Mélange en place (Fisher-Yates) ; `random` injecté dans les tests. */
function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items;
}

/**
 * Lit le quiz écrit par le modèle. Null s'il reste moins de questions que le minimum.
 *
 * Leçon : une question est écartée si sa citation ne se retrouve pas mot pour mot dans le
 * document ; rien d'inventé n'est attribué au cours de l'élève. Exercices : la réponse vient
 * d'une règle ou d'un calcul, il n'y a rien à citer ; l'exercice pris pour modèle est gardé s'il
 * se retrouve dans le document, sinon la question reste, sans lui.
 *
 * Le passage enregistré et le rang de sa page viennent du document, jamais du modèle. Les
 * propositions d'un QCM sont mélangées : la bonne réponse n'est pas toujours à la même place.
 */
export function parseQuiz(
  text: string,
  pages: readonly string[],
  random: () => number = Math.random,
): Quiz | null {
  const raw = firstJsonObject(text);
  if (typeof raw !== "object" || raw === null) return null;
  const draft = raw as { kind?: unknown; objective?: unknown; questions?: unknown };
  const candidates = Array.isArray(draft.questions) ? (draft.questions as unknown[]) : [];
  // Nature illisible : traitée comme une leçon, le cas le plus strict (citation obligatoire).
  const kind = QuizKind.safeParse(draft.kind).data ?? "lesson";
  const objective = typeof draft.objective === "string" ? draft.objective.trim().slice(0, 200) : "";
  const questions: Question[] = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const { quote, ...rest } = candidate as { quote?: unknown };
    const source =
      typeof quote === "string"
        ? findQuote(pages, quote, kind === "lesson" ? QUIZ_QUOTE_MIN : QUIZ_MODEL_MIN)
        : null;
    if (kind === "lesson" && !source) continue;
    const parsed = QuizQuestion.safeParse({ ...rest, source });
    if (!parsed.success) continue;
    const question = parsed.data;
    // Exercices : jamais ceux du document, qui sont les devoirs de l'élève.
    if (kind === "practice" && reusesDocument(question.prompt, pages)) continue;
    // Deux fois la même question : une seule est gardée.
    const key = normalize(question.prompt);
    if (seen.has(key)) continue;
    seen.add(key);
    if (question.kind === "mcq") {
      const right = question.choices[question.answer] as string;
      const choices = shuffle([...question.choices], random);
      questions.push({ ...question, choices, answer: choices.indexOf(right) });
    } else {
      questions.push(question);
    }
    if (questions.length === QUIZ_MAX_QUESTIONS) break;
  }

  const quiz = Quiz.safeParse({ kind, objective, questions });
  return quiz.success ? quiz.data : null;
}

/** Tout ce qu'un quiz montre à l'élève, en un texte : pour le faire classer avant affichage. */
export function quizText(quiz: Quiz): string {
  return [
    quiz.objective,
    ...quiz.questions.flatMap((q) => [
      q.prompt,
      ...(q.kind === "mcq" ? q.choices : []),
      q.explanation,
    ]),
  ]
    .filter(Boolean)
    .join("\n");
}
