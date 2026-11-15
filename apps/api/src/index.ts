import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createDb } from "@studia/db";
import {
  createRedisEventBus,
  GENERATE_QUEUE,
  INGEST_QUEUE,
  ingestJobOptions,
  type GenerateJob,
  type IngestJob,
} from "@studia/events";
import { createS3Store } from "@studia/storage";
import { Queue } from "bullmq";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createAuthService } from "./modules/identity/auth.ts";
import { createConsentService } from "./modules/identity/consent.ts";
import { createMailer } from "./modules/identity/mailer.ts";
import { createShutdown } from "./shutdown.ts";

const config = loadConfig();

// ADR-0004 : deux connexions non propriétaires. studia_api passe par withUser() (RLS),
// studia_auth ne voit que les tables d'authentification.
const apiPool = createDb(config.database.apiUrl);
const authPool = createDb(config.database.authUrl, { max: 5 });

const events = createRedisEventBus(config.redisUrl);
// Un job par génération, sans rejeu : le worker clôt lui-même une génération en échec.
const generateQueue = new Queue<GenerateJob>(GENERATE_QUEUE, {
  connection: { url: config.redisUrl, enableOfflineQueue: false },
  defaultJobOptions: { attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 },
});
generateQueue.on("error", () => {});
// Lecture des documents déposés (STU-018) : un job par document, réessayé par la file.
const ingestQueue = new Queue<IngestJob>(INGEST_QUEUE, {
  connection: { url: config.redisUrl, enableOfflineQueue: false },
});
ingestQueue.on("error", () => {});
// Les flux SSE restent ouverts longtemps : sans les fermer, l'arrêt propre attendrait leur fin.
const stopping = new AbortController();

const store = config.storage ? createS3Store(config.storage) : undefined;
// Hors production, le bucket du stockage local est créé au besoin ; en production il est provisionné.
if (store && config.env !== "production") {
  store.ensureBucket().catch(() => console.warn("Stockage S3 injoignable : dépôt indisponible."));
}

const mailer = createMailer(config);
const auth = createAuthService({ config, authDb: authPool.db, mailer });
const consent = createConsentService({
  authDb: authPool.db,
  mailer,
  webOrigin: config.webOrigin,
});

const app = createApp({
  webOrigin: config.webOrigin,
  auth,
  apiDb: apiPool.db,
  consent,
  events,
  queue: {
    enqueue: async (generationId) => {
      await generateQueue.add("generate", { generationId }, { jobId: generationId });
    },
  },
  store,
  ingest: {
    enqueue: async (documentId) => {
      await ingestQueue.add("ingest", { documentId }, ingestJobOptions(documentId));
    },
  },
  shutdown: stopping.signal,
  clientIp: (c) => getConnInfo(c).remote.address,
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`API Studia prête sur http://localhost:${info.port}`);
});

const shutdown = createShutdown({
  server,
  resources: [
    apiPool.close,
    authPool.close,
    events.close,
    () => generateQueue.close(),
    () => ingestQueue.close(),
  ],
});
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    stopping.abort();
    void shutdown(signal);
  });
}
