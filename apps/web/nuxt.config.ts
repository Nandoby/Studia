import { DEFAULT_LOCALE, LOCALES } from "@studia/i18n";

export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: true },
  typescript: { strict: true },

  // Design system (STU-013, ADR-0006) : tokens, Tailwind, polices, composants Ui*, useTheme.
  extends: ["@studia/ui"],

  modules: ["@nuxtjs/i18n"],

  // ADR-0007 : le site relaie /api/auth/* et /v1/* vers l'API, joignable seulement en interne.
  runtimeConfig: {
    apiUrl: "http://127.0.0.1:3001", // NUXT_API_URL
  },

  // Pages dont le rendu dépend de la session (email dans la charge utile) : jamais en cache.
  routeRules: {
    "/espace": { headers: { "cache-control": "private, no-store" } },
    "/en/espace": { headers: { "cache-control": "private, no-store" } },
    "/exercice": { headers: { "cache-control": "private, no-store" } },
    "/en/exercice": { headers: { "cache-control": "private, no-store" } },
    "/documents": { headers: { "cache-control": "private, no-store" } },
    "/en/documents": { headers: { "cache-control": "private, no-store" } },
    "/documents/**": { headers: { "cache-control": "private, no-store" } },
    "/en/documents/**": { headers: { "cache-control": "private, no-store" } },
    "/quiz/**": { headers: { "cache-control": "private, no-store" } },
    "/en/quiz/**": { headers: { "cache-control": "private, no-store" } },
    "/connexion": { headers: { "cache-control": "private, no-store" } },
    "/en/connexion": { headers: { "cache-control": "private, no-store" } },
  },

  // i18n (STU-014, ADR-0006) : français sans préfixe, anglais sous /en, hreflang.
  i18n: {
    defaultLocale: DEFAULT_LOCALE,
    strategy: "prefix_except_default",
    locales: LOCALES.map((l) => ({
      code: l.code,
      language: l.language,
      name: l.name,
      file: `${l.code}.ts`,
    })),
    // URL absolues des liens hreflang ; surchargée au déploiement par NUXT_PUBLIC_I18N_BASE_URL.
    baseUrl: "http://localhost:3000",
    // Pas de redirection selon le navigateur : chaque URL a une langue stable (SEO, cache).
    detectBrowserLanguage: false,
  },

  app: {
    head: {
      titleTemplate: "%s · Studia",
      meta: [{ name: "viewport", content: "width=device-width, initial-scale=1" }],
    },
  },
});
