import { createDb } from "@studia/db";
import { createMemoryEventBus } from "@studia/events";
import { ApiError, HealthResponse } from "@studia/schemas";
import { afterAll, describe, expect, it, vi } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { createApp } from "./app.ts";
import type { AuthService } from "./modules/identity/auth.ts";
import { createConsentService } from "./modules/identity/consent.ts";
import { createConsoleMailer } from "./modules/identity/mailer.ts";

const WEB = "http://localhost:3000";
// Connexion jamais ouverte (postgres.js se connecte à la première requête).
const unusedDb = createDb("postgres://nobody:nothing@127.0.0.1:1/none", { max: 1 });
afterAll(() => unusedDb.close());

function makeApp(auth: Partial<AuthService> = {}) {
  const fullAuth: AuthService = {
    handler: vi.fn(async () => new Response("auth", { status: 200 })),
    getSession: vi.fn(async () => null),
    ...auth,
  };
  const app = createApp({
    webOrigin: WEB,
    auth: fullAuth,
    apiDb: unusedDb.db,
    consent: createConsentService({
      authDb: unusedDb.db,
      mailer: createConsoleMailer(() => {}),
      webOrigin: WEB,
    }),
    events: createMemoryEventBus(),
    queue: { enqueue: async () => {} },
    clientIp: () => "203.0.113.7",
  });
  return { app, auth: fullAuth };
}

describe("GET /health", () => {
  it("répond 200 avec un corps conforme au contrat et la version du package", async () => {
    const res = await makeApp().app.request("/health");
    expect(res.status).toBe(200);
    const body = HealthResponse.parse(await res.json());
    expect(body.service).toBe("api");
    expect(body.version).toBe(pkg.version);
  });

  it("répond 404 en JSON sur une route inconnue", async () => {
    const res = await makeApp().app.request("/nope");
    expect(res.status).toBe(404);
    expect(ApiError.parse(await res.json()).error).toBe("not_found");
  });
});

describe("en-têtes de sécurité", () => {
  it("interdit l'affichage en iframe, le sniffing et tout chargement de ressource", async () => {
    const res = await makeApp().app.request("/health");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("strict-transport-security")).toMatch(/max-age=/);
  });
});

describe("CORS", () => {
  const preflight = (origin: string) =>
    makeApp().app.request("/v1/me", {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "GET" },
    });

  it("autorise le front avec cookies", async () => {
    const res = await preflight(WEB);
    expect(res.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("n'autorise pas une autre origine", async () => {
    const res = await preflight("https://evil.example");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("routes d'authentification", () => {
  it("délègue /api/auth/* à Better Auth avec l'IP de la socket", async () => {
    const { app, auth } = makeApp();
    const res = await app.request("/api/auth/get-session");
    expect(res.status).toBe(200);
    expect(auth.handler).toHaveBeenCalledWith(expect.any(Request), "203.0.113.7");
  });
});

describe("GET /v1/me", () => {
  it("répond 401 sans session", async () => {
    const res = await makeApp().app.request("/v1/me");
    expect(res.status).toBe(401);
    expect(ApiError.parse(await res.json()).error).toBe("unauthorized");
  });

  it("répond 500 générique si la vérification de session échoue", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { app } = makeApp({
      getSession: async () => {
        throw new Error("base indisponible : détail interne");
      },
    });
    const res = await app.request("/v1/me");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    // Le journal ne reprend pas le message (une erreur Drizzle y met requête et paramètres).
    expect(String(spy.mock.calls[0]?.[0])).not.toContain("détail interne");
    spy.mockRestore();
  });
});

describe("protections des requêtes", () => {
  it("refuse un corps trop gros sur les routes d'auth", async () => {
    const { app, auth } = makeApp();
    const res = await app.request("/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: { "content-type": "application/json", origin: WEB },
      body: JSON.stringify({ email: "a@example.test", name: "x".repeat(20_000) }),
    });
    expect(res.status).toBe(413);
    expect(auth.handler).not.toHaveBeenCalled();
  });

  it("refuse une requête mutante d'une autre origine sur /v1", async () => {
    const res = await makeApp().app.request("/v1/me", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://evil.example",
      },
      body: "a=1",
    });
    expect(res.status).toBe(403);
  });
});
