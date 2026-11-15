import { defineConfig, devices } from "@playwright/test";
import { OUTBOX_FILE } from "./e2e/paths.ts";

/**
 * Tests de bout en bout (STU-037, STU-067). Ils tournent sur les builds de production du site
 * (`.output`) et de l'API (`dist`), avec une vraie base : on teste ce qui sera déployé.
 * Turbo construit les deux avant (`test:e2e` dépend de `build` et `@studia/api#build`).
 * Base : DATABASE_URL, API_DATABASE_URL, AUTH_DATABASE_URL et BETTER_AUTH_SECRET viennent de
 * `.env` (local) ou de l'environnement (CI), migrée et rôles activés (`db:migrate`, `db:dev-roles`).
 */
const port = Number(process.env.E2E_PORT ?? 3300);
const apiPort = Number(process.env.E2E_API_PORT ?? 3301);
const baseURL = `http://127.0.0.1:${port}`;
const apiURL = `http://127.0.0.1:${apiPort}`;
const isCI = Boolean(process.env.CI);

/**
 * Redis des tests : une base à part de celle du développement. Sans cela, un worker lancé par
 * `pnpm dev` prendrait les travaux mis en file par l'API de test (lecture des photos déposées)
 * et appellerait le modèle pour de vrai.
 */
function e2eRedisUrl(): string {
  // Sans variable : l'adresse du docker-compose, que l'API prendrait d'elle-même en base 0.
  const url = new URL(process.env.REDIS_URL || "redis://127.0.0.1:63790");
  url.pathname = "/15";
  return url.toString();
}
const redisUrl = e2eRedisUrl();

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  // Un test qui ne passe qu'au second essai fait échouer la CI : l'instabilité se corrige.
  failOnFlakyTests: isCI,
  ...(isCI ? { workers: 2 } : {}),
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    locale: "fr-FR",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  // Chromium seulement : il traite 127.0.0.1 comme contexte sécurisé, donc accepte le cookie
  // `secure` du thème servi en http. Vérifier ce point avant d'ajouter Firefox ou WebKit.
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      // .env est déjà chargé (e2e/paths.ts) ; l'env explicite ci-dessous l'emporte.
      command: "node ../api/dist/index.mjs",
      url: `${apiURL}/health`,
      reuseExistingServer: !isCI,
      timeout: 60_000,
      env: {
        NODE_ENV: "test",
        API_PORT: String(apiPort),
        // ADR-0007 : le navigateur ne parle qu'au site, qui relaie vers l'API.
        WEB_ORIGIN: baseURL,
        BETTER_AUTH_URL: baseURL,
        TRUSTED_PROXIES: "127.0.0.1,::1",
        MAIL_OUTBOX_FILE: OUTBOX_FILE,
        // Demande et ouverture d'un lien comptent toutes deux : 5 ne suffit pas à la suite E2E.
        E2E_MAGIC_LINK_RATE_MAX: "100",
        REDIS_URL: redisUrl,
      },
    },
    {
      command: "node .output/server/index.mjs",
      url: baseURL,
      reuseExistingServer: !isCI,
      timeout: 60_000,
      env: {
        HOST: "127.0.0.1",
        PORT: String(port),
        NUXT_API_URL: apiURL,
        // Le serveur de prod exige une URL publique en https (check-base-url.ts).
        NUXT_PUBLIC_I18N_BASE_URL: "https://studia.example",
      },
    },
  ],
});
