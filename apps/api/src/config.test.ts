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
    expect(loadConfig({ ...base, WEB_ORIGIN: "http://localhost:3005/fr/" }).webOrigin).toBe(
      "http://localhost:3005",
    );
  });

  it("réserve NODE_ENV=development à un site local", () => {
    expect(() => loadConfig({ ...base, WEB_ORIGIN: "https://app.studia.test" })).toThrow(
      /réservé à un site local/,
    );
    expect(() => loadConfig({ ...base, BETTER_AUTH_URL: "https://app.studia.test" })).toThrow(
      /réservé à un site local/,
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
      REDIS_URL: "rediss://cache.studia.test:6379",
    });
    expect(cfg.env).toBe("production");
  });

  it("utilise le Valkey local par défaut, mais exige REDIS_URL en production", () => {
    expect(loadConfig({ ...base, REDIS_URL: "" }).redisUrl).toBe("redis://127.0.0.1:63790");
    expect(loadConfig({ ...base, REDIS_URL: "redis://cache:6379" }).redisUrl).toBe(
      "redis://cache:6379",
    );
    expect(() => loadConfig({ ...base, REDIS_URL: "http://cache:6379" })).toThrow(
      /Configuration invalide/,
    );
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: "production",
        WEB_ORIGIN: "https://app.studia.test",
        BETTER_AUTH_URL: "https://api.studia.test",
      }),
    ).toThrow(/REDIS_URL obligatoire/);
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

  it("garde 5 liens magiques par IP, sauf réglage explicite en test E2E", () => {
    expect(loadConfig({ ...base, NODE_ENV: "development" }).auth.magicLinkRateMax).toBe(5);
    expect(
      loadConfig({
        ...base,
        NODE_ENV: "test",
        WEB_ORIGIN: "http://127.0.0.1:3300",
        BETTER_AUTH_URL: "http://127.0.0.1:3300",
        E2E_MAGIC_LINK_RATE_MAX: "100",
      }).auth.magicLinkRateMax,
    ).toBe(100);
  });

  it("refuse E2E_MAGIC_LINK_RATE_MAX en test si le site n'est pas local", () => {
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: "test",
        WEB_ORIGIN: "https://app.studia.test",
        BETTER_AUTH_URL: "https://app.studia.test",
        E2E_MAGIC_LINK_RATE_MAX: "100",
      }),
    ).toThrow(/E2E_MAGIC_LINK_RATE_MAX/);
  });

  it("refuse E2E_MAGIC_LINK_RATE_MAX hors des tests", () => {
    for (const NODE_ENV of ["development", "production"]) {
      expect(() =>
        loadConfig({
          ...base,
          NODE_ENV,
          WEB_ORIGIN: "https://app.studia.test",
          BETTER_AUTH_URL: "https://app.studia.test",
          E2E_MAGIC_LINK_RATE_MAX: "100",
        }),
      ).toThrow(/E2E_MAGIC_LINK_RATE_MAX/);
    }
  });

  it("découpe la liste des proxys de confiance", () => {
    expect(
      loadConfig({ ...base, TRUSTED_PROXIES: "10.0.0.1, 10.1.0.0/16," }).auth.trustedProxies,
    ).toEqual(["10.0.0.1", "10.1.0.0/16"]);
  });

  describe("stockage S3 (STU-016)", () => {
    const s3 = {
      S3_ENDPOINT: "http://127.0.0.1:58333",
      S3_BUCKET: "studia-dev",
      S3_ACCESS_KEY_ID: "studia",
      S3_SECRET_ACCESS_KEY: "secret",
    };

    it("est absent sans variables, complet avec, région par défaut comprise", () => {
      expect(loadConfig({ ...base, S3_ENDPOINT: "" }).storage).toBeNull();
      expect(loadConfig({ ...base, ...s3 }).storage).toEqual({
        endpoint: s3.S3_ENDPOINT,
        bucket: "studia-dev",
        region: "us-east-1",
        accessKeyId: "studia",
        secretAccessKey: "secret",
      });
      expect(loadConfig({ ...base, ...s3, S3_REGION: "fr-par" }).storage?.region).toBe("fr-par");
    });

    it("refuse une configuration partielle", () => {
      expect(() => loadConfig({ ...base, ...s3, S3_BUCKET: "" })).toThrow(/vont ensemble/);
    });

    it("exige HTTPS en production", () => {
      const prod = {
        ...base,
        NODE_ENV: "production",
        WEB_ORIGIN: "https://studia.test",
        BETTER_AUTH_URL: "https://studia.test",
        REDIS_URL: "redis://cache.internal:6379",
        ...s3,
      };
      expect(() => loadConfig(prod)).toThrow(/S3_ENDPOINT/);
      expect(
        loadConfig({ ...prod, S3_ENDPOINT: "https://s3.fr-par.scw.cloud" }).storage,
      ).not.toBeNull();
    });
  });
});
