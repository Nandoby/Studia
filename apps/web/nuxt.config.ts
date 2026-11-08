export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  devtools: { enabled: true },
  typescript: { strict: true },
  app: {
    head: {
      htmlAttrs: { lang: "fr" },
      title: "Studia",
    },
  },
});
