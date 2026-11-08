import { z } from "zod";

const EnvSchema = z.object({
  // Une valeur vide (.env copié sans la remplir) retombe sur le défaut.
  API_PORT: z.preprocess(
    (v) => (v === "" || v === undefined ? undefined : v),
    z.coerce.number().int().min(1).max(65535).default(3001),
  ),
});

export interface ApiConfig {
  port: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuration invalide : ${z.prettifyError(parsed.error)}`);
  }
  return { port: parsed.data.API_PORT };
}
