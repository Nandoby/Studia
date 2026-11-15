import { loadLlmConfig, type LlmConfig } from "@studia/prompts";
import type { S3Config } from "@studia/storage";
import { z } from "zod";

/** Une valeur vide (.env copié sans la remplir) est traitée comme absente. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"], {
    error: "NODE_ENV obligatoire (development, test ou production)",
  }),
  /** Rôle propriétaire (ADR-0004) : le worker écrit générations et ledger. */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Stockage des fichiers déposés (ADR-0011) : le worker y lit les documents à recopier. */
  S3_ENDPOINT: optional(z.url({ protocol: /^https?$/ })),
  S3_BUCKET: optional(z.string().min(1)),
  S3_REGION: optional(z.string().min(1)),
  S3_ACCESS_KEY_ID: optional(z.string().min(1)),
  S3_SECRET_ACCESS_KEY: optional(z.string().min(1)),
});

export interface WorkerConfig {
  env: "development" | "test" | "production";
  databaseUrl: string;
  redisUrl: string;
  /** Null sans clé : les générations échouent proprement, le crédit est rendu. */
  llm: LlmConfig | null;
  /** Null si non configuré : les lectures de documents échouent proprement. */
  storage: S3Config | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuration invalide : ${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  const s3 = [e.S3_ENDPOINT, e.S3_BUCKET, e.S3_ACCESS_KEY_ID, e.S3_SECRET_ACCESS_KEY];
  if (s3.some(Boolean) && !s3.every(Boolean)) {
    throw new Error(
      "Configuration invalide : S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID et S3_SECRET_ACCESS_KEY vont ensemble",
    );
  }
  if (e.NODE_ENV === "production" && e.S3_ENDPOINT && !e.S3_ENDPOINT.startsWith("https://")) {
    throw new Error("Configuration invalide : S3_ENDPOINT en HTTPS obligatoire en production");
  }
  return {
    storage:
      e.S3_ENDPOINT && e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY
        ? {
            endpoint: e.S3_ENDPOINT,
            bucket: e.S3_BUCKET,
            region: e.S3_REGION ?? "us-east-1",
            accessKeyId: e.S3_ACCESS_KEY_ID,
            secretAccessKey: e.S3_SECRET_ACCESS_KEY,
          }
        : null,
    env: parsed.data.NODE_ENV,
    databaseUrl: parsed.data.DATABASE_URL,
    redisUrl: parsed.data.REDIS_URL,
    llm: loadLlmConfig(env),
  };
}
