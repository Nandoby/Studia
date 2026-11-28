import type {
  ClaimedGeneration,
  ConversationTurn,
  GenerationFailureRecord,
  GenerationUsage,
} from "@studia/db";
import type { GenerationEventBus } from "@studia/events";
import {
  costMicroEur,
  LlmError,
  MODERATION_PROMPT,
  moderationFlag,
  moderationUserMessage,
  NOTES_PROMPT,
  notesText,
  notesUserMessage,
  parseModeration,
  parseNotes,
  parseQuiz,
  parseTutorTurn,
  QUIZ_PROMPT,
  QUIZ_SOURCE_MAX_CHARS,
  quizUserMessage,
  quizDocument,
  quizText,
  SOLUTION_PROMPT,
  SolutionStreamParser,
  solutionUserMessage,
  TUTOR_PROMPT,
  tutorMessages,
  type LlmClient,
  type LlmResult,
  type NotesFigure,
  type SolutionItem,
  type TutorExchange,
} from "@studia/prompts";
import { TutorTurn, type ModerationVerdict, type SseEvent } from "@studia/schemas";

/** Accès à la base, injecté : les fonctions de `@studia/db` en production, un faux en test. */
export interface GenerationStore {
  claim(id: string): Promise<ClaimedGeneration | null>;
  complete(id: string, result: GenerationUsage & { output: unknown }): Promise<boolean>;
  fail(id: string, failure: GenerationFailureRecord): Promise<boolean>;
  /** Tours aboutis d'un exercice guidé, du premier au dernier (ADR-0009). */
  turns(conversationId: string): Promise<ConversationTurn[]>;
  /** Texte lu d'un document de cet élève, page par page ; null s'il n'est plus disponible. */
  documentPages(documentId: string, userId: string): Promise<string[] | null>;
  /** Illustrations de ce document, hors décorations (STU-101) ; vide s'il n'en a pas. */
  documentFigures(documentId: string, userId: string): Promise<NotesFigure[]>;
}

export interface GenerateDeps {
  store: GenerationStore;
  events: GenerationEventBus;
  /** Null quand aucune clé n'est configurée : la génération échoue et le crédit est rendu. */
  llm: LlmClient | null;
  /** Durée maximale d'un appel au modèle ; au-delà il est annulé. */
  timeoutMs?: number;
  /** Attente entre deux tentatives d'enregistrement d'un échec (0 dans les tests). */
  retryDelayMs?: number;
}

/**
 * Codes d'échec, stockés dans `generations.error` et envoyés à l'élève (traduits côté site).
 * Jamais le message d'origine : il pourrait citer l'énoncé.
 */
export type GenerationFailure =
  | "unsupported"
  | "llm_unavailable"
  | "llm_busy"
  | "refused"
  | "truncated"
  | "invalid_output"
  /**
   * Quiz (ADR-0013) ou fiche (ADR-0014) : cours supprimé ou vide depuis la demande, ou trop long
   * pour une seule génération.
   */
  | "document_unavailable"
  | "document_too_long"
  /** Modération (ADR-0010) : contenu refusé, ou élève en détresse à orienter vers de l'aide. */
  | "moderated"
  | "distress"
  /** Le verdict de modération est resté illisible : on ne répond pas, l'élève peut réessayer. */
  | "moderation_failed";

/** Une solution de dix étapes tient largement dans cette limite, réflexion comprise. */
const MAX_TOKENS = 6000;
/** Un message du tuteur fait quelques phrases. */
const TUTOR_MAX_TOKENS = 1500;
/** Cinq questions avec explications et citations, réflexion comprise. */
const QUIZ_MAX_TOKENS = 8000;
/** Une fiche de trente points avec leurs passages, réflexion comprise. */
const NOTES_MAX_TOKENS = 10_000;
/** Le verdict de modération tient en une ligne ; au-delà de ce délai, on répond sans lui. */
const MODERATION_MAX_TOKENS = 200;
const MODERATION_ATTEMPTS = 2;
const MODERATION_TIMEOUT_MS = 15_000;
const FAIL_ATTEMPTS = 3;

class Failure extends Error {
  readonly code: GenerationFailure;
  readonly usage: GenerationUsage | undefined;
  constructor(code: GenerationFailure, usage?: GenerationUsage) {
    super(code);
    this.code = code;
    this.usage = usage;
  }
}

function usageOf(result: LlmResult): GenerationUsage {
  return {
    model: result.model,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    cachedTokens: result.usage.cacheReadTokens,
    costMicroEur: costMicroEur(result.tier, result.usage),
  };
}

function eventOf(item: SolutionItem, stepCount: number): SseEvent {
  return item.kind === "step"
    ? {
        type: "step",
        index: item.index,
        markdown: item.step.explanation,
        work: item.step.work,
        kind: "step",
      }
    : { type: "step", index: stepCount, markdown: item.finalAnswer, work: "", kind: "answer" };
}

function toFailure(err: unknown): Failure {
  if (err instanceof Failure) return err;
  if (err instanceof LlmError && err.kind === "rate_limited") return new Failure("llm_busy");
  return new Failure("llm_unavailable");
}

interface RunContext {
  deps: GenerateDeps;
  llm: LlmClient;
  generation: ClaimedGeneration;
  /** Ce que l'élève a écrit pour cette génération : énoncé, ou message au tuteur. */
  input: string;
  /** Texte du cours, page par page, pour une génération qui part d'un document. */
  pages: readonly string[];
  show(event: SseEvent): Promise<void>;
}
type Runner = (ctx: RunContext) => Promise<{ usage: GenerationUsage; output: unknown }>;

/** Annule l'appel au modèle au délai maximal ; `abort` permet aussi de l'arrêter plus tôt. */
async function withTimeout<T>(ms: number, call: (abort: AbortController) => Promise<T>) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), ms);
  try {
    return await call(abort);
  } finally {
    clearTimeout(timeout);
    abort.abort();
  }
}

/** Solveur (ADR-0008) : chaque étape est montrée dès qu'elle est complète. */
const runSolution: Runner = async ({ deps, llm, input, show }) => {
  const parser = new SolutionStreamParser();
  let stepCount = 0;
  const emit = async (items: SolutionItem[]) => {
    for (const item of items) {
      await show(eventOf(item, stepCount));
      if (item.kind === "step") stepCount++;
    }
  };

  // Lecture arrêtée dès que la réponse devient inexploitable : inutile de payer la suite
  // d'une réponse qu'on rejettera.
  const result = await withTimeout(deps.timeoutMs ?? 90_000, async (abort) => {
    let done: LlmResult | null = null;
    const stream = llm.stream({
      task: "solution",
      system: SOLUTION_PROMPT.system,
      messages: [{ role: "user", content: solutionUserMessage(input) }],
      maxTokens: MAX_TOKENS,
      signal: abort.signal,
    });
    for await (const event of stream) {
      if (event.type === "done") done = event;
      else {
        await emit(parser.push(event.text));
        if (parser.invalid) break;
      }
    }
    return done;
  });
  if (parser.invalid) throw new Failure("invalid_output");
  if (!result) throw new Failure("llm_unavailable");
  const usage = usageOf(result);
  if (result.stopReason === "refusal") throw new Failure("refused", usage);
  if (result.stopReason === "max_tokens") throw new Failure("truncated", usage);

  const { items, solution } = parser.finish();
  if (!solution) throw new Failure("invalid_output", usage);
  await emit(items);
  return { usage, output: solution };
};

/**
 * Tuteur (ADR-0009) : un message court, validé en entier avant d'être montré. Le modèle reçoit
 * les tours déjà aboutis de l'exercice, puis ce que l'élève vient d'écrire.
 */
const runTutor: Runner = async ({ deps, llm, generation, input, show }) => {
  const history: TutorExchange[] = [];
  if (generation.conversationId) {
    for (const { input: past, output } of await deps.store.turns(generation.conversationId)) {
      const turn = TutorTurn.safeParse(output);
      if (!turn.success) throw new Failure("unsupported");
      history.push({ input: past, turn: turn.data });
    }
    // Un message sans premier tour abouti n'a pas d'énoncé à quoi se rattacher.
    if (history.length === 0) throw new Failure("unsupported");
  }

  const result = await withTimeout(deps.timeoutMs ?? 90_000, (abort) =>
    llm.complete({
      task: "tutor",
      system: TUTOR_PROMPT.system(generation.examMode),
      messages: tutorMessages(history, input),
      maxTokens: TUTOR_MAX_TOKENS,
      signal: abort.signal,
    }),
  );
  const usage = usageOf(result);
  if (result.stopReason === "refusal") throw new Failure("refused", usage);
  if (result.stopReason === "max_tokens") throw new Failure("truncated", usage);
  const turn = parseTutorTurn(result.text);
  if (!turn) throw new Failure("invalid_output", usage);

  await show({
    type: "step",
    index: history.length,
    markdown: turn.reply,
    work: "",
    kind: turn.solved ? "solved" : "reply",
  });
  return { usage, output: turn };
};

/**
 * Quiz tiré d'un cours (ADR-0013). Le cours est une donnée non fiable, passée dans un bloc à
 * part. Rien n'est montré avant la fin : le quiz est validé en entier, citations comprises.
 */
const runQuiz: Runner = async ({ deps, llm, generation, pages }) => {
  const result = await withTimeout(deps.timeoutMs ?? 120_000, (abort) =>
    llm.complete({
      task: "quiz",
      system: QUIZ_PROMPT.system,
      document: quizDocument(pages),
      messages: [{ role: "user", content: quizUserMessage(generation.locale) }],
      maxTokens: QUIZ_MAX_TOKENS,
      signal: abort.signal,
    }),
  );
  const usage = usageOf(result);
  if (result.stopReason === "refusal") throw new Failure("refused", usage);
  if (result.stopReason === "max_tokens") throw new Failure("truncated", usage);
  const quiz = parseQuiz(result.text, pages);
  if (!quiz) throw new Failure("invalid_output", usage);

  // Un cours piégé peut faire écrire autre chose que des questions de cours, et une citation
  // exacte ne dit rien du reste : ce qui sera montré est classé à son tour. Sans verdict net
  // (panne, délai, réponse illisible), le quiz n'est pas montré.
  const check = await moderate(deps, llm, quizText(quiz));
  const total = totalUsage(usage, check.usage) ?? usage;
  if (check.outcome === "unreadable" || check.flags.includes("moderation_unavailable")) {
    throw new Failure("moderation_failed", total);
  }
  if (check.outcome !== "ok") throw new Failure("moderated", total);
  return { usage: total, output: quiz };
};

/**
 * Fiche de révision tirée d'un cours (ADR-0014), sur le même modèle que le quiz : rien n'est
 * montré avant la fin, chaque point de leçon est appuyé sur un passage retrouvé dans le cours, et
 * ce qui sera montré est classé à son tour.
 */
const runNotes: Runner = async ({ deps, llm, generation, pages }) => {
  // Les illustrations ne sont qu'un plus : sans elles, la fiche se fait quand même.
  const figures = generation.documentId
    ? await deps.store
        .documentFigures(generation.documentId, generation.userId)
        .catch((err: unknown): NotesFigure[] => {
          // Une trace de la panne, sans rien du contenu (jamais une description).
          console.warn(
            JSON.stringify({
              level: "warn",
              job: "generate",
              event: "figures_unavailable",
              name: (err as Error)?.name ?? "?",
            }),
          );
          return [];
        })
    : [];
  const result = await withTimeout(deps.timeoutMs ?? 120_000, (abort) =>
    llm.complete({
      task: "notes",
      system: NOTES_PROMPT.system,
      document: quizDocument(pages),
      messages: [{ role: "user", content: notesUserMessage(generation.locale, figures) }],
      maxTokens: NOTES_MAX_TOKENS,
      signal: abort.signal,
    }),
  );
  const usage = usageOf(result);
  if (result.stopReason === "refusal") throw new Failure("refused", usage);
  if (result.stopReason === "max_tokens") throw new Failure("truncated", usage);
  const notes = parseNotes(result.text, pages, figures);
  if (!notes) throw new Failure("invalid_output", usage);

  const check = await moderate(deps, llm, notesText(notes));
  const total = totalUsage(usage, check.usage) ?? usage;
  if (check.outcome === "unreadable" || check.flags.includes("moderation_unavailable")) {
    throw new Failure("moderation_failed", total);
  }
  if (check.outcome !== "ok") throw new Failure("moderated", total);
  return { usage: total, output: notes };
};

interface Moderation {
  /** « unreadable » : aucun verdict lisible malgré une seconde tentative. */
  outcome: ModerationVerdict["verdict"] | "unreadable";
  /** Coût des appels de modération, ajouté à celui de la génération. Null si aucun n'a abouti. */
  usage: GenerationUsage | null;
  /** Trace enregistrée sur la génération ; vide quand tout va bien. */
  flags: string[];
}

/**
 * Modération de ce que l'élève a écrit (ADR-0010). Ne lève jamais.
 * - Verdict illisible ou tronqué : une seconde tentative, puis on ne répond pas. Un texte ne doit
 *   pas pouvoir se faire accepter en brouillant la réponse du modèle de modération.
 * - Le modèle de modération refuse de lire le texte : tenu pour refusé.
 * - Panne ou délai dépassé (rien que l'élève puisse provoquer) : on répond quand même, le modèle
 *   principal garde ses propres garde-fous, et on en garde la trace.
 */
async function moderate(deps: GenerateDeps, llm: LlmClient, input: string): Promise<Moderation> {
  let usage: GenerationUsage | null = null;
  try {
    for (let attempt = 1; attempt <= MODERATION_ATTEMPTS; attempt++) {
      const result = await withTimeout(
        Math.min(deps.timeoutMs ?? MODERATION_TIMEOUT_MS, MODERATION_TIMEOUT_MS),
        (abort) =>
          llm.complete({
            task: "moderate",
            system: MODERATION_PROMPT.system,
            messages: [{ role: "user", content: moderationUserMessage(input) }],
            maxTokens: MODERATION_MAX_TOKENS,
            signal: abort.signal,
          }),
      );
      usage = totalUsage(usageOf(result), usage) ?? null;
      const verdict: ModerationVerdict | null =
        result.stopReason === "refusal"
          ? { verdict: "blocked", category: "other" }
          : result.stopReason === "end"
            ? parseModeration(result.text)
            : null;
      if (verdict) {
        const flags = verdict.verdict === "ok" ? [] : [moderationFlag(verdict)];
        return { outcome: verdict.verdict, usage, flags };
      }
    }
    return { outcome: "unreadable", usage, flags: ["moderation_unreadable"] };
  } catch {
    return { outcome: "ok", usage, flags: ["moderation_unavailable"] };
  }
}

/** L'échec à déclarer quand la modération s'oppose à la réponse ; null si elle l'autorise. */
function refusalOf({ outcome }: Moderation): Failure | null {
  if (outcome === "ok") return null;
  if (outcome === "unreadable") return new Failure("moderation_failed");
  return new Failure(outcome === "distress" ? "distress" : "moderated");
}

/** Coût total d'une génération : l'appel principal, s'il a eu lieu, plus la modération. */
function totalUsage(
  main: GenerationUsage | undefined,
  moderation: GenerationUsage | null | undefined,
): GenerationUsage | undefined {
  if (!main || !moderation) return main ?? moderation ?? undefined;
  return {
    model: main.model,
    inputTokens: main.inputTokens + moderation.inputTokens,
    outputTokens: main.outputTokens + moderation.outputTokens,
    cachedTokens: main.cachedTokens + moderation.cachedTokens,
    costMicroEur: main.costMicroEur + moderation.costMicroEur,
  };
}

const RUNNERS: Partial<Record<ClaimedGeneration["type"], Runner>> = {
  solution: runSolution,
  tutor: runTutor,
  quiz: runQuiz,
  notes: runNotes,
};

/** Générations qui partent du texte lu d'un document de l'élève, jamais d'un énoncé saisi. */
const FROM_DOCUMENT: ReadonlySet<ClaimedGeneration["type"]> = new Set(["quiz", "notes"]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Traite une génération : appelle le modèle, publie chaque étape dès qu'elle est complète,
 * puis enregistre le résultat et le coût.
 *
 * En cas d'échec, l'élève récupère son crédit seulement si rien ne lui a été montré : sinon
 * une demande conçue pour casser la fin de la réponse donnerait des solutions gratuites.
 * Un échec est un état de la génération, pas une erreur du job : pas de rejeu, qui rappellerait
 * le modèle. La fonction ne lève que si l'échec lui-même n'a pas pu être enregistré.
 */
export async function processGeneration(deps: GenerateDeps, generationId: string): Promise<void> {
  const generation = await deps.store.claim(generationId);
  if (!generation) return;
  const publish = (event: SseEvent) => deps.events.publish(generationId, event);
  let shown = 0;
  let moderation: Promise<Moderation> | null = null;

  try {
    await publish({ type: "status", status: "running" });
    const run = RUNNERS[generation.type];
    if (!run) throw new Failure("unsupported");
    // Cours supprimé avant le traitement : la génération a perdu son document.
    if (FROM_DOCUMENT.has(generation.type) && !generation.documentId) {
      throw new Failure("document_unavailable");
    }
    // Une génération part soit d'un énoncé saisi, soit du texte lu d'un document de l'élève.
    let pages: readonly string[] = [];
    let input = generation.input;
    if (generation.documentId) {
      const read = await deps.store.documentPages(generation.documentId, generation.userId);
      const text = read ? quizDocument(read).trim() : "";
      if (!read || text === "") throw new Failure("document_unavailable");
      // Jamais de coupe silencieuse : un quiz ou une fiche sur un cours tronqué ignorerait la fin.
      if (text.length > QUIZ_SOURCE_MAX_CHARS) throw new Failure("document_too_long");
      pages = read;
      input = text;
    }
    if (!input) throw new Failure("unsupported");
    if (!deps.llm) throw new Failure("llm_unavailable");

    // La modération part en parallèle de la réponse, pour ne pas retarder la première étape du
    // solveur. Le tuteur répond en un seul bloc : pour lui, on attend le verdict avant d'appeler
    // le modèle principal, sinon un texte refusé coûterait une réponse entière.
    // Le texte d'un cours est classé comme un énoncé (ADR-0012) avant de servir à une génération.
    const verdict = (moderation = moderate(deps, deps.llm, input));
    const allowed = async () => {
      const refusal = refusalOf(await verdict);
      if (refusal) throw refusal;
    };
    if (generation.type !== "solution") await allowed();
    // Une génération à partir d'un document n'a que ce verdict pour garde-fou : sans lui (panne,
    // délai dépassé sur un long cours), elle n'a pas lieu. L'élève est remboursé.
    if (generation.documentId && (await verdict).flags.includes("moderation_unavailable")) {
      throw new Failure("moderation_failed");
    }
    const { usage: mainUsage, output } = await run({
      deps,
      llm: deps.llm,
      generation,
      input,
      pages,
      // Tout ce qui est montré à l'élève passe par ici : rien avant le verdict de modération,
      // et c'est ce qui décide du remboursement.
      show: async (event) => {
        await allowed();
        await publish(event);
        shown++;
      },
    });
    // Même si rien n'a été montré : une génération n'aboutit jamais contre le verdict.
    await allowed();
    const { usage: moderationUsage, flags } = await verdict;
    const usage = totalUsage(mainUsage, moderationUsage) ?? mainUsage;
    await publish({
      type: "usage",
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
    });
    // La base d'abord : quand l'élève reçoit « done », la génération est bien enregistrée.
    // Faux si elle a été close entre-temps : rien à annoncer, le flux lira l'état en base.
    const result = { ...usage, output, ...(flags.length > 0 ? { moderationFlags: flags } : {}) };
    if (await deps.store.complete(generationId, result)) {
      await publish({ type: "done" });
    }
  } catch (err) {
    const failure = toFailure(err);
    if (!(err instanceof Failure) && !(err instanceof LlmError)) {
      // Panne inattendue (base, Redis…) : on la signale, sans rien du contenu.
      console.error(
        JSON.stringify({ level: "error", job: "generate", name: (err as Error)?.name ?? "?" }),
      );
    }
    const moderated = moderation ? await moderation : null;
    // Si rien n'a été montré, le verdict de modération prime sur une autre cause d'échec : un
    // élève en détresse doit voir le message de soutien, pas « la réponse n'est pas arrivée ».
    const refusal = moderated && shown === 0 ? refusalOf(moderated) : null;
    const code = refusal?.code ?? failure.code;
    const closed = await failWithRetry(deps, generationId, {
      error: code,
      refund: shown === 0,
      ...totalUsage(failure.usage, moderated?.usage),
      ...(moderated && moderated.flags.length > 0 ? { moderationFlags: moderated.flags } : {}),
    });
    // Faux : la génération était déjà close (par exemple réussie, « done » non publié).
    if (closed) await publish({ type: "error", code, message: "" }).catch(() => {});
  }
}

/**
 * Enregistrer l'échec est ce qui rend le crédit et libère l'élève : on insiste. Si la base
 * reste indisponible, l'erreur remonte et le job reste visible en échec dans la file.
 */
async function failWithRetry(
  deps: GenerateDeps,
  generationId: string,
  failure: GenerationFailureRecord,
): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await deps.store.fail(generationId, failure);
    } catch (err) {
      if (attempt >= FAIL_ATTEMPTS) throw err;
      await sleep((deps.retryDelayMs ?? 500) * attempt);
    }
  }
}
