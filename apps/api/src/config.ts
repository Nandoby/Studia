import { z } from "zod";

/** Une valeur vide (.env copié sans la remplir) est traitée comme absente. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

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
    /** Redis ou Valkey : mémoire tampon des générations en cours (reprise SSE). */
    REDIS_URL: optional(z.url({ protocol: /^rediss?$/ })),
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
    /** Stockage des fichiers déposés, compatible S3 et hébergé en UE (ADR-0002, ADR-0011). */
    S3_ENDPOINT: optional(z.url({ protocol: /^https?$/ })),
    S3_BUCKET: optional(z.string().min(1)),
    S3_REGION: optional(z.string().min(1)),
    S3_ACCESS_KEY_ID: optional(z.string().min(1)),
    S3_SECRET_ACCESS_KEY: optional(z.string().min(1)),
    /** Dev et tests E2E : emails écrits dans ce fichier (JSON par ligne) au lieu de la console. */
    MAIL_OUTBOX_FILE: optional(z.string().min(1)),
    /**
     * Tests E2E uniquement : plafond des liens magiques par IP et par 10 minutes (5 sinon).
     * Tous les tests partent de 127.0.0.1 ; refusé hors NODE_ENV=test.
     */
    E2E_MAGIC_LINK_RATE_MAX: optional(z.coerce.number().int().min(1).max(1000)),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_CLIENT_SECRET"],
        message: "GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET vont ensemble",
      });
    }
    // Double garde : un déploiement lancé par erreur en NODE_ENV=test ne lève pas la limite
    // pour autant, car son site n'est pas servi en local.
    const local = (url: string) => LOOPBACK_HOSTS.has(new URL(url).hostname);
    if (
      env.E2E_MAGIC_LINK_RATE_MAX !== undefined &&
      (env.NODE_ENV !== "test" || !local(env.WEB_ORIGIN) || !local(env.BETTER_AUTH_URL))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["E2E_MAGIC_LINK_RATE_MAX"],
        message: "E2E_MAGIC_LINK_RATE_MAX réservé aux tests locaux (NODE_ENV=test, site en local)",
      });
    }
    // En développement, l'API accepte le site local sur n'importe quel port (STU-091) :
    // ce mode ne doit jamais servir un site joignable d'ailleurs.
    if (env.NODE_ENV === "development" && !(local(env.WEB_ORIGIN) && local(env.BETTER_AUTH_URL))) {
      ctx.addIssue({
        code: "custom",
        path: ["NODE_ENV"],
        message: "NODE_ENV=development réservé à un site local (WEB_ORIGIN et BETTER_AUTH_URL)",
      });
    }
    const s3 = [env.S3_ENDPOINT, env.S3_BUCKET, env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY];
    if (s3.some(Boolean) && !s3.every(Boolean)) {
      ctx.addIssue({
        code: "custom",
        path: ["S3_ENDPOINT"],
        message: "S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID et S3_SECRET_ACCESS_KEY vont ensemble",
      });
    }
    if (env.NODE_ENV === "production") {
      if (env.S3_ENDPOINT && !env.S3_ENDPOINT.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: ["S3_ENDPOINT"],
          message: "HTTPS obligatoire en production",
        });
      }
      for (const key of ["WEB_ORIGIN", "BETTER_AUTH_URL"] as const) {
        if (!env[key].startsWith("https://")) {
          ctx.addIssue({ code: "custom", path: [key], message: "HTTPS obligatoire en production" });
        }
      }
      if (!env.REDIS_URL) {
        ctx.addIssue({
          code: "custom",
          path: ["REDIS_URL"],
          message: "REDIS_URL obligatoire en production",
        });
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
    /** Liens magiques par IP et par 10 minutes (ADR-0004). */
    magicLinkRateMax: number;
  };
  database: { apiUrl: string; authUrl: string };
  /** Hors production, Valkey local de `pnpm db:up` par défaut. */
  redisUrl: string;
  /** Boîte d'envoi de test (hors production), sinon null. */
  mailOutboxFile: string | null;
  /** Stockage des fichiers ; null si non configuré (le dépôt répond alors 503). */
  storage: {
    endpoint: string;
    bucket: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
  } | null;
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
      magicLinkRateMax: e.E2E_MAGIC_LINK_RATE_MAX ?? 5,
    },
    database: { apiUrl: e.API_DATABASE_URL, authUrl: e.AUTH_DATABASE_URL },
    redisUrl: e.REDIS_URL ?? "redis://127.0.0.1:63790",
    mailOutboxFile: e.MAIL_OUTBOX_FILE ?? null,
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
  };
}
