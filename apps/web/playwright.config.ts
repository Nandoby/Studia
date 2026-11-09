import { defineConfig, devices } from "@playwright/test";

/**
 * Tests de bout en bout (STU-037). Ils tournent sur le build de production (`.output`),
 * pas sur `nuxt dev` : on teste ce qui sera déployé, SSR compris.
 * Turbo construit l'application avant (`test:e2e` dépend de `build`).
 */
const port = Number(process.env.E2E_PORT ?? 3300);
const baseURL = `http://127.0.0.1:${port}`;
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./e2e",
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
  webServer: {
    command: "node .output/server/index.mjs",
    url: baseURL,
    reuseExistingServer: !isCI,
    timeout: 60_000,
    env: {
      HOST: "127.0.0.1",
      PORT: String(port),
      // Le serveur de prod exige une URL publique en https (check-base-url.ts).
      NUXT_PUBLIC_I18N_BASE_URL: "https://studia.example",
    },
  },
});
