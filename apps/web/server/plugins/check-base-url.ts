/**
 * Refuse de démarrer en production si l'URL publique (liens hreflang et canoniques) n'est pas
 * configurée : sans elle, les moteurs de recherche recevraient des URL en localhost (ADR-0006).
 */
export default defineNitroPlugin(() => {
  if (import.meta.dev) return;
  const baseUrl = String(useRuntimeConfig().public.i18n?.baseUrl ?? "");
  if (!/^https:\/\//.test(baseUrl)) {
    throw new Error(
      `NUXT_PUBLIC_I18N_BASE_URL doit être l'URL publique en https (reçu : « ${baseUrl} »).`,
    );
  }
});
