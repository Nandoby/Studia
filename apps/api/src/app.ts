import type { Db } from "@studia/db";
import type { GenerationEventBus } from "@studia/events";
import { HealthResponse } from "@studia/schemas";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import pkg from "../package.json" with { type: "json" };
import type { ObjectStore } from "@studia/storage";
import { documentRoutes } from "./modules/documents/routes.ts";
import type { AuthService } from "./modules/identity/auth.ts";
import type { ConsentService } from "./modules/identity/consent.ts";
import { guardianRoutes, meRoutes } from "./modules/identity/routes.ts";
import {
  generationCreateRoutes,
  type GenerationQueue,
} from "./modules/platform/generation-create.ts";
import { generationHistoryRoutes } from "./modules/platform/generation-history.ts";
import { generationRoutes } from "./modules/platform/generation-stream.ts";
import { notesRoutes, quizRoutes } from "./modules/platform/course-artifacts.ts";

export const API_VERSION = pkg.version;

export interface AppDeps {
  webOrigin: string;
  auth: AuthService;
  /** Connexion studia_api (API_DATABASE_URL). */
  apiDb: Db;
  /** Déclaration d'âge et consentement parental (connexion studia_auth). */
  consent: ConsentService;
  /** Événements des générations, produits par le worker et diffusés en SSE. */
  events: GenerationEventBus;
  /** File des générations, traitée par le worker. */
  queue: GenerationQueue;
  /** Stockage des fichiers déposés ; absent si non configuré. */
  store?: ObjectStore | undefined;
  /** File des lectures de documents, traitée par le worker (STU-018). */
  ingest?: { enqueue(documentId: string): Promise<void> } | undefined;
  /** Déclenché à l'arrêt de l'API : ferme les flux SSE ouverts. */
  shutdown?: AbortSignal;
  /** Adresse IP de la socket cliente (absente dans les tests sans serveur). */
  clientIp?: (c: Context) => string | undefined;
}

export function createApp(deps: AppDeps) {
  const app = new Hono();

  // API JSON : aucune ressource à charger, aucun affichage en iframe.
  app.use(
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      xFrameOptions: "DENY",
    }),
  );
  app.use(
    cors({
      origin: deps.webOrigin,
      credentials: true,
      allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type"],
      maxAge: 600,
    }),
  );

  app.get("/health", (c) => {
    const body = HealthResponse.parse({ status: "ok", service: "api", version: API_VERSION });
    return c.json(body);
  });

  // Les routes d'auth n'ont que de petits corps JSON.
  const smallBody = bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) => c.json({ error: "payload_too_large" }, 413),
  });

  app.on(["GET", "POST"], "/api/auth/*", smallBody, (c) =>
    deps.auth.handler(c.req.raw, deps.clientIp?.(c)),
  );

  // Routes métier : en plus du CORS, refus des requêtes mutantes d'une autre origine.
  app.use("/v1/*", csrf({ origin: deps.webOrigin }));
  app.route("/v1/me", meRoutes(deps));
  app.use("/v1/guardian-consents/*", smallBody);
  app.route("/v1/guardian-consents", guardianRoutes(deps));
  // Un énoncé fait 4000 caractères au plus, soit jusqu'à 24 Ko une fois échappé en JSON.
  app.use(
    "/v1/generations/*",
    bodyLimit({
      maxSize: 32 * 1024,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
  );
  app.route(
    "/v1/generations",
    generationCreateRoutes({ ...deps, rateLimit: (key, rule) => deps.consent.allow(key, rule) }),
  );
  app.route("/v1/generations", generationRoutes(deps));
  app.route("/v1/generations", generationHistoryRoutes(deps));
  app.route(
    "/v1/quizzes",
    quizRoutes({ ...deps, rateLimit: (key, rule) => deps.consent.allow(key, rule) }),
  );
  app.route(
    "/v1/notes",
    notesRoutes({ ...deps, rateLimit: (key, rule) => deps.consent.allow(key, rule) }),
  );
  // Le fichier lui-même ne passe pas par l'API : seulement son annonce (nom, type, taille).
  app.use("/v1/documents/*", smallBody);
  app.route(
    "/v1/documents",
    documentRoutes({ ...deps, rateLimit: (key, rule) => deps.consent.allow(key, rule) }),
  );

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    // Refus volontaires des middlewares (CSRF 403…) : on garde leur statut.
    if (err instanceof HTTPException && err.status < 500) {
      const code = err.status === 403 ? "forbidden" : "bad_request";
      return c.json({ error: code }, err.status);
    }
    // Pas l'erreur brute : une erreur Drizzle contient la requête et ses paramètres
    // (identifiants, emails). Le suivi détaillé passera par Sentry (filtrage des données).
    console.error(
      JSON.stringify({ level: "error", method: c.req.method, path: c.req.path, name: err.name }),
    );
    return c.json({ error: "internal" }, 500);
  });

  return app;
}
