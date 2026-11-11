import type { ClaimedGeneration, GenerationUsage } from "@studia/db";
import type { GenerationEventBus } from "@studia/events";
import {
  costMicroEur,
  LlmError,
  SOLUTION_PROMPT,
  SolutionStreamParser,
  stepMarkdown,
  type LlmClient,
  type LlmResult,
  type SolutionItem,
} from "@studia/prompts";
import type { SseEvent } from "@studia/schemas";

/** Accès à la base, injecté : les fonctions de `@studia/db` en production, un faux en test. */
export interface GenerationStore {
  claim(id: string): Promise<ClaimedGeneration | null>;
  complete(id: string, result: GenerationUsage & { output: unknown }): Promise<boolean>;
  fail(id: string, failure: { error: string } & Partial<GenerationUsage>): Promise<boolean>;
}

export interface GenerateDeps {
  store: GenerationStore;
  events: GenerationEventBus;
  /** Null quand aucune clé n'est configurée : la génération échoue et le crédit est rendu. */
  llm: LlmClient | null;
}

/**
 * Codes d'échec, stockés dans `generations.error` et envoyés à l'élève (traduits côté site).
 * Jamais le message d'origine : il pourrait citer l'énoncé.
 */
export type GenerationFailure =
  "unsupported" | "llm_unavailable" | "llm_busy" | "refused" | "truncated" | "invalid_output";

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
    ? { type: "step", index: item.index, markdown: stepMarkdown(item.step), kind: "step" }
    : { type: "step", index: stepCount, markdown: item.finalAnswer, kind: "answer" };
}

/**
 * Traite une génération : appelle le modèle, publie chaque étape dès qu'elle est complète,
 * puis enregistre le résultat et le coût. En cas d'échec, l'élève récupère son crédit.
 * Ne lève pas : un échec est un état de la génération, pas une erreur du job (pas de rejeu,
 * qui rappellerait le modèle).
 */
export async function processGeneration(deps: GenerateDeps, generationId: string): Promise<void> {
  const generation = await deps.store.claim(generationId);
  if (!generation) return;
  const publish = (event: SseEvent) => deps.events.publish(generationId, event);

  try {
    await publish({ type: "status", status: "running" });
    if (generation.type !== "solution" || !generation.input) throw new Failure("unsupported");
    if (!deps.llm) throw new Failure("llm_unavailable");

    const parser = new SolutionStreamParser();
    let stepCount = 0;
    const emit = async (items: SolutionItem[]) => {
      for (const item of items) {
        await publish(eventOf(item, stepCount));
        if (item.kind === "step") stepCount++;
      }
    };

    let result: LlmResult | null = null;
    const stream = deps.llm.stream({
      task: "solution",
      system: SOLUTION_PROMPT.system,
      messages: [{ role: "user", content: generation.input }],
    });
    for await (const event of stream) {
      if (event.type === "delta") await emit(parser.push(event.text));
      else result = event;
    }
    if (!result) throw new Failure("llm_unavailable");
    const usage = usageOf(result);
    if (result.stopReason === "refusal") throw new Failure("refused", usage);
    if (result.stopReason === "max_tokens") throw new Failure("truncated", usage);

    const { items, solution } = parser.finish();
    if (!solution) throw new Failure("invalid_output", usage);
    await emit(items);
    await publish({
      type: "usage",
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
    });
    // La base d'abord : quand l'élève reçoit « done », la génération est bien enregistrée.
    await deps.store.complete(generationId, { ...usage, output: solution });
    await publish({ type: "done" });
  } catch (err) {
    const failure = toFailure(err);
    await deps.store.fail(generationId, { error: failure.code, ...failure.usage });
    await publish({ type: "error", code: failure.code, message: "" }).catch(() => {});
    if (!(err instanceof Failure) && !(err instanceof LlmError)) {
      // Panne inattendue (base, Redis…) : la génération est close, mais on le signale.
      console.error(
        JSON.stringify({ level: "error", job: "generate", name: (err as Error)?.name ?? "?" }),
      );
    }
  }
}

function toFailure(err: unknown): Failure {
  if (err instanceof Failure) return err;
  if (err instanceof LlmError && err.kind === "rate_limited") return new Failure("llm_busy");
  return new Failure("llm_unavailable");
}
