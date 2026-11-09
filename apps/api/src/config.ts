import { z } from "zod";

/** Une valeur vide (.env copié sans la remplir) est traitée comme absente. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const origin = z.url({ protocol: /^https?$/ }).transform((u) => new URL(u).origin);

const EnvSchema = z
  .object({
    // Obligatoire : un oubli ne doit pas basculer silencieusement en mode développement
    // (liens de connexion dans les journaux, cookies non Secure).
    NODE_ENV: z.enum(["development", "test", "production"], {
      error: "NODE_ENV obligatoire (development, test ou production)",
    }),
    API_PORT: z.preprocess(
      (v) => (v === "" || v === undefined ? undefined : v),
      z.coerce.number().int().min(1).max(65535).default(3001),
    ),
    WEB_ORIGIN: optional(origin).default("http://localhost:3000"),
    BETTER_AUTH_URL: optional(origin).default("http://localhost:3001"),
    BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET : 32 caractères minimum"),
    API_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    AUTH_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    GOOGLE_CLIENT_ID: optional(z.string().min(1)),
    GOOGLE_CLIENT_SECRET: optional(z.string().min(1)),
    /** Proxys de confiance (IP ou CIDR, séparés par des virgules) devant l'API. */
    TRUSTED_PROXIES: optional(
      z
        .string()
        .transform((s) =>
          s
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean),
        )
        .pipe(z.array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]))),
    ),
    /** Dev et tests E2E : emails écrits dans ce fichier (JSON par ligne) au lieu de la console. */
    MAIL_OUTBOX_FILE: optional(z.string().min(1)),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_CLIENT_SECRET"],
        message: "GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET vont ensemble",
      });
    }
    if (env.NODE_ENV === "production") {
      for (const key of ["WEB_ORIGIN", "BETTER_AUTH_URL"] as const) {
        if (!env[key].startsWith("https://")) {
          ctx.addIssue({ code: "custom", path: [key], message: "HTTPS obligatoire en production" });
        }
      }
      if (env.MAIL_OUTBOX_FILE) {
        ctx.addIssue({
          code: "custom",
          path: ["MAIL_OUTBOX_FILE"],
          message: "MAIL_OUTBOX_FILE interdit en production (liens de connexion sur disque)",
        });
      }
    }
  });

export interface ApiConfig {
  env: "development" | "test" | "production";
  port: number;
  webOrigin: string;
  auth: {
    baseUrl: string;
    secret: string;
    google: { clientId: string; clientSecret: string } | null;
    trustedProxies: string[];
  };
  database: { apiUrl: string; authUrl: string };
  /** Boîte d'envoi de test (hors production), sinon null. */
  mailOutboxFile: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuration invalide : ${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  return {
    env: e.NODE_ENV,
    port: e.API_PORT,
    webOrigin: e.WEB_ORIGIN,
    auth: {
      baseUrl: e.BETTER_AUTH_URL,
      secret: e.BETTER_AUTH_SECRET,
      google:
        e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET
          ? { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET }
          : null,
      trustedProxies: e.TRUSTED_PROXIES ?? [],
    },
    database: { apiUrl: e.API_DATABASE_URL, authUrl: e.AUTH_DATABASE_URL },
    mailOutboxFile: e.MAIL_OUTBOX_FILE ?? null,
  };
}
