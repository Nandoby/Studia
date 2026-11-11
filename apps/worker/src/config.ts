import { loadLlmConfig, type LlmConfig } from "@studia/prompts";
import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"], {
    error: "NODE_ENV obligatoire (development, test ou production)",
  }),
  /** Rôle propriétaire (ADR-0004) : le worker écrit générations et ledger. */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});

export interface WorkerConfig {
  env: "development" | "test" | "production";
  databaseUrl: string;
  redisUrl: string;
  /** Null sans clé : les générations échouent proprement, le crédit est rendu. */
  llm: LlmConfig | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuration invalide : ${z.prettifyError(parsed.error)}`);
  }
  return {
    env: parsed.data.NODE_ENV,
    databaseUrl: parsed.data.DATABASE_URL,
    redisUrl: parsed.data.REDIS_URL,
    llm: loadLlmConfig(env),
  };
}
