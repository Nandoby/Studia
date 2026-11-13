import {
  claimGeneration,
  completeGeneration,
  conversationTurns,
  createDb,
  failGeneration,
  failStaleGenerations,
} from "@studia/db";
import { createRedisEventBus, GENERATE_QUEUE, type GenerateJob } from "@studia/events";
import { createLlmClient } from "@studia/prompts";
import { Worker } from "bullmq";
import { loadConfig } from "./config.ts";
import { processGeneration, type GenerateDeps } from "./generate.ts";
import { sweepStaleGenerations } from "./sweep.ts";

const config = loadConfig();
const pool = createDb(config.databaseUrl, { max: 5 });
const events = createRedisEventBus(config.redisUrl);

const deps: GenerateDeps = {
  store: {
    claim: (id) => claimGeneration(pool.db, id),
    complete: (id, result) => completeGeneration(pool.db, id, result),
    fail: (id, failure) => failGeneration(pool.db, id, failure),
    turns: (conversationId) => conversationTurns(pool.db, conversationId),
  },
  events,
  llm: config.llm ? createLlmClient(config.llm) : null,
};

const worker = new Worker<GenerateJob>(
  GENERATE_QUEUE,
  (job) => processGeneration(deps, job.data.generationId),
  { connection: { url: config.redisUrl }, concurrency: 4 },
);
worker.on("error", (err) => {
  console.error(JSON.stringify({ level: "error", scope: "worker", name: err.name }));
});

console.log(
  `Worker Studia prêt (file ${GENERATE_QUEUE}). IA : ${
    config.llm
      ? `clé configurée${config.llm.forceTier ? `, niveau forcé ${config.llm.forceTier}` : ""}`
      : "indisponible, pas de clé"
  }.`,
);

// Balai des générations bloquées : au démarrage (reprise après un arrêt brutal), puis toutes
// les cinq minutes. Sans effet de bord si plusieurs workers le font en même temps.
const sweep = () =>
  void sweepStaleGenerations({ failStale: () => failStaleGenerations(pool.db), events });
sweep();
const sweeper = setInterval(sweep, 5 * 60 * 1000);

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(sweeper);
    // Laisse finir les générations en cours, puis ferme les connexions.
    void worker
      .close()
      .then(() => Promise.all([events.close(), pool.close()]))
      .finally(() => process.exit(0));
  });
}
