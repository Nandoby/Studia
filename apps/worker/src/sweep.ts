import type { GenerationEventBus } from "@studia/events";

export interface SweepDeps {
  /** Clôt les générations bloquées et rend leur crédit ; renvoie leurs identifiants. */
  failStale(): Promise<string[]>;
  events: GenerationEventBus;
}

/**
 * Balai des générations bloquées (STU-086, ADR-0008) : un worker arrêté en plein travail laisse
 * des générations « en cours » que personne ne finira. Elles passent en échec, le crédit est
 * rendu, et les flux encore ouverts reçoivent la fin. Ne lève jamais : une panne passagère de
 * la base ou de Redis sera rattrapée au passage suivant.
 */
export async function sweepStaleGenerations(deps: SweepDeps): Promise<number> {
  let ids: string[];
  try {
    ids = await deps.failStale();
  } catch (err) {
    console.error(
      JSON.stringify({ level: "error", job: "sweep", name: (err as Error)?.name ?? "?" }),
    );
    return 0;
  }
  for (const id of ids) {
    await deps.events.publish(id, { type: "error", code: "timeout", message: "" }).catch(() => {});
  }
  if (ids.length > 0)
    console.log(JSON.stringify({ level: "info", job: "sweep", failed: ids.length }));
  return ids.length;
}

export interface IngestSweepDeps {
  /** Clôt les lectures bloquées et renvoie les documents reçus jamais mis en file. */
  sweep(): Promise<{ failed: number; waiting: string[] }>;
  enqueue(documentId: string): Promise<void>;
}

/**
 * Balai des lectures de documents (STU-018) : les lectures bloquées passent en échec, et les
 * photos reçues pendant que la file était indisponible y sont remises. Ne lève jamais.
 */
export async function sweepDocumentIngests(deps: IngestSweepDeps): Promise<number> {
  try {
    const { failed, waiting } = await deps.sweep();
    let lost = 0;
    for (const id of waiting) await deps.enqueue(id).catch(() => void lost++);
    if (failed > 0 || waiting.length > 0) {
      // `lost` : file indisponible, ces documents seront repris au passage suivant.
      const requeued = waiting.length - lost;
      console.log(JSON.stringify({ level: "info", job: "ingest-sweep", failed, requeued, lost }));
    }
    return failed + waiting.length;
  } catch (err) {
    console.error(
      JSON.stringify({ level: "error", job: "ingest-sweep", name: (err as Error)?.name ?? "?" }),
    );
    return 0;
  }
}
