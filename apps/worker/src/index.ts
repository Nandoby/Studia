import {
  claimDocumentIngest,
  claimGeneration,
  completeDocumentIngest,
  completeGeneration,
  conversationTurns,
  createDb,
  documentFiguresFor,
  documentPagesFor,
  failDocumentIngest,
  failGeneration,
  failStaleGenerations,
  replaceDocumentFile,
  sweepDocumentIngests as sweepIngestRows,
} from "@studia/db";
import {
  createRedisEventBus,
  GENERATE_QUEUE,
  INGEST_QUEUE,
  ingestJobOptions,
  type GenerateJob,
  type IngestJob,
} from "@studia/events";
import { createLlmClient } from "@studia/prompts";
import { createS3Store } from "@studia/storage";
import { Queue, Worker } from "bullmq";
import { loadConfig } from "./config.ts";
import { processGeneration, type GenerateDeps } from "./generate.ts";
import { cropFigure, prepareImage } from "./image.ts";
import { processIngest, type IngestDeps } from "./ingest.ts";
import { sweepDocumentIngests, sweepStaleGenerations } from "./sweep.ts";

const config = loadConfig();
const pool = createDb(config.databaseUrl, { max: 5 });
const events = createRedisEventBus(config.redisUrl);

const deps: GenerateDeps = {
  store: {
    claim: (id) => claimGeneration(pool.db, id),
    complete: (id, result) => completeGeneration(pool.db, id, result),
    fail: (id, failure) => failGeneration(pool.db, id, failure),
    turns: (conversationId) => conversationTurns(pool.db, conversationId),
    documentPages: (documentId, userId) => documentPagesFor(pool.db, documentId, userId),
    documentFigures: (documentId, userId) => documentFiguresFor(pool.db, documentId, userId),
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

// Lecture des documents déposés (STU-018) : une photo à la fois par appel au modèle.
const llm = deps.llm;
const ingestDeps: IngestDeps = {
  store: {
    claim: (id) => claimDocumentIngest(pool.db, id),
    complete: (id, result, writeFigures) =>
      completeDocumentIngest(pool.db, id, result, writeFigures),
    fail: (id, failure) => failDocumentIngest(pool.db, id, failure),
    replaceFile: (id, file, write) => replaceDocumentFile(pool.db, id, file, write),
  },
  files: config.storage ? createS3Store(config.storage) : null,
  llm,
  prepareImage,
  cropFigure,
};
const ingestWorker = new Worker<IngestJob>(
  INGEST_QUEUE,
  (job) =>
    processIngest(
      ingestDeps,
      job.data.documentId,
      job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
    ),
  { connection: { url: config.redisUrl }, concurrency: 2 },
);
ingestWorker.on("error", (err) => {
  console.error(JSON.stringify({ level: "error", scope: "ingest", name: err.name }));
});
// Même réglage que l'API : un document = un job, réessayé deux fois en cas de panne passagère.
const ingestQueue = new Queue<IngestJob>(INGEST_QUEUE, { connection: { url: config.redisUrl } });
ingestQueue.on("error", (err) => {
  console.error(JSON.stringify({ level: "error", scope: "ingest-queue", name: err.name }));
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
const sweepGenerations = () =>
  void sweepStaleGenerations({ failStale: () => failStaleGenerations(pool.db), events });
const sweepIngests = () =>
  void sweepDocumentIngests({
    sweep: () => sweepIngestRows(pool.db),
    enqueue: async (documentId) => {
      await ingestQueue.add("ingest", { documentId }, ingestJobOptions(documentId));
    },
  });
const sweep = () => {
  sweepGenerations();
  sweepIngests();
};
sweep();
const sweeper = setInterval(sweep, 5 * 60 * 1000);

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(sweeper);
    // Laisse finir les générations en cours, puis ferme les connexions.
    void Promise.all([worker.close(), ingestWorker.close()])
      .then(() => Promise.all([events.close(), pool.close(), ingestQueue.close()]))
      .finally(() => process.exit(0));
  });
}
