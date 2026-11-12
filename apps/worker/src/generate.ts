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
  parseTutorTurn,
  SOLUTION_PROMPT,
  SolutionStreamParser,
  solutionUserMessage,
  TUTOR_PROMPT,
  tutorMessages,
  type LlmClient,
  type LlmResult,
  type SolutionItem,
  type TutorExchange,
} from "@studia/prompts";
import { TutorTurn, type SseEvent } from "@studia/schemas";

/** Accès à la base, injecté : les fonctions de `@studia/db` en production, un faux en test. */
export interface GenerationStore {
  claim(id: string): Promise<ClaimedGeneration | null>;
  complete(id: string, result: GenerationUsage & { output: unknown }): Promise<boolean>;
  fail(id: string, failure: GenerationFailureRecord): Promise<boolean>;
  /** Tours aboutis d'un exercice guidé, du premier au dernier (ADR-0009). */
  turns(conversationId: string): Promise<ConversationTurn[]>;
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
  "unsupported" | "llm_unavailable" | "llm_busy" | "refused" | "truncated" | "invalid_output";

/** Une solution de dix étapes tient largement dans cette limite, réflexion comprise. */
const MAX_TOKENS = 6000;
/** Un message du tuteur fait quelques phrases. */
const TUTOR_MAX_TOKENS = 1500;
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
  show(event: SseEvent): Promise<void>;
}
type Runner = (ctx: RunContext) => Promise<{ usage: GenerationUsage; output: unknown }>;

/** Annule l'appel au modèle au délai maximal ; `abort` permet aussi de l'arrêter plus tôt. */
async function withTimeout<T>(deps: GenerateDeps, call: (abort: AbortController) => Promise<T>) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), deps.timeoutMs ?? 90_000);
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
  const result = await withTimeout(deps, async (abort) => {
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

  const result = await withTimeout(deps, (abort) =>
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

const RUNNERS: Partial<Record<ClaimedGeneration["type"], Runner>> = {
  solution: runSolution,
  tutor: runTutor,
};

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

  try {
    await publish({ type: "status", status: "running" });
    const run = RUNNERS[generation.type];
    if (!run || !generation.input) throw new Failure("unsupported");
    if (!deps.llm) throw new Failure("llm_unavailable");

    const { usage, output } = await run({
      deps,
      llm: deps.llm,
      generation,
      input: generation.input,
      // Tout ce qui est montré à l'élève passe par ici : c'est ce qui décide du remboursement.
      show: async (event) => {
        await publish(event);
        shown++;
      },
    });
    await publish({
      type: "usage",
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
    });
    // La base d'abord : quand l'élève reçoit « done », la génération est bien enregistrée.
    // Faux si elle a été close entre-temps : rien à annoncer, le flux lira l'état en base.
    if (await deps.store.complete(generationId, { ...usage, output })) {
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
    const closed = await failWithRetry(deps, generationId, {
      error: failure.code,
      refund: shown === 0,
      ...failure.usage,
    });
    // Faux : la génération était déjà close (par exemple réussie, « done » non publié).
    if (closed) await publish({ type: "error", code: failure.code, message: "" }).catch(() => {});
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
