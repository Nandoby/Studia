import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

const base = {
  NODE_ENV: "development",
  BETTER_AUTH_SECRET: "x".repeat(32),
  API_DATABASE_URL: "postgres://studia_api:pw@127.0.0.1:5432/studia",
  AUTH_DATABASE_URL: "postgres://studia_auth:pw@127.0.0.1:5432/studia",
};

describe("loadConfig", () => {
  it("utilise 3001 par défaut", () => {
    expect(loadConfig(base).port).toBe(3001);
  });

  it("traite une valeur vide comme absente", () => {
    const cfg = loadConfig({ ...base, API_PORT: "", WEB_ORIGIN: "", GOOGLE_CLIENT_ID: "" });
    expect(cfg.port).toBe(3001);
    expect(cfg.webOrigin).toBe("http://localhost:3000");
    expect(cfg.auth.google).toBeNull();
  });

  it("lit un port numérique", () => {
    expect(loadConfig({ ...base, API_PORT: "3999" }).port).toBe(3999);
  });

  it("refuse une valeur non numérique", () => {
    expect(() => loadConfig({ ...base, API_PORT: "abc" })).toThrow(/Configuration invalide/);
  });

  it("refuse un port hors plage", () => {
    expect(() => loadConfig({ ...base, API_PORT: "70000" })).toThrow(/Configuration invalide/);
  });

  it("normalise WEB_ORIGIN en origine (sans chemin ni slash final)", () => {
    expect(loadConfig({ ...base, WEB_ORIGIN: "https://app.studia.test/fr/" }).webOrigin).toBe(
      "https://app.studia.test",
    );
  });

  it("exige un secret d'au moins 32 caractères", () => {
    expect(() => loadConfig({ ...base, BETTER_AUTH_SECRET: "court" })).toThrow(/32 caractères/);
    expect(() => loadConfig({ ...base, BETTER_AUTH_SECRET: undefined })).toThrow(
      /Configuration invalide/,
    );
  });

  it("exige les deux identifiants Google ou aucun", () => {
    expect(() => loadConfig({ ...base, GOOGLE_CLIENT_ID: "id" })).toThrow(/vont ensemble/);
    expect(
      loadConfig({ ...base, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" }).auth.google,
    ).toEqual({ clientId: "id", clientSecret: "s" });
  });

  it("exige HTTPS en production", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production" })).toThrow(/HTTPS obligatoire/);
    const cfg = loadConfig({
      ...base,
      NODE_ENV: "production",
      WEB_ORIGIN: "https://app.studia.test",
      BETTER_AUTH_URL: "https://api.studia.test",
    });
    expect(cfg.env).toBe("production");
  });

  it("exige NODE_ENV (pas de bascule silencieuse en développement)", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: undefined })).toThrow(/NODE_ENV obligatoire/);
  });

  it("refuse un proxy de confiance invalide", () => {
    expect(() => loadConfig({ ...base, TRUSTED_PROXIES: "10.0.0.1, proxy.local" })).toThrow(
      /Configuration invalide/,
    );
  });

  it("lit la boîte d'envoi de test (MAIL_OUTBOX_FILE), absente par défaut", () => {
    expect(loadConfig(base).mailOutboxFile).toBeNull();
    expect(loadConfig({ ...base, MAIL_OUTBOX_FILE: "/tmp/outbox.jsonl" }).mailOutboxFile).toBe(
      "/tmp/outbox.jsonl",
    );
  });

  it("refuse MAIL_OUTBOX_FILE en production (liens de connexion écrits sur disque)", () => {
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: "production",
        WEB_ORIGIN: "https://app.studia.test",
        BETTER_AUTH_URL: "https://app.studia.test",
        MAIL_OUTBOX_FILE: "/tmp/outbox.jsonl",
      }),
    ).toThrow(/MAIL_OUTBOX_FILE/);
  });

  it("découpe la liste des proxys de confiance", () => {
    expect(
      loadConfig({ ...base, TRUSTED_PROXIES: "10.0.0.1, 10.1.0.0/16," }).auth.trustedProxies,
    ).toEqual(["10.0.0.1", "10.1.0.0/16"]);
  });
});
