import type fr from "./locales/fr.json";

/** Langues de Studia (ADR-0006). Le français est la langue par défaut, sans préfixe d'URL. */
export const LOCALES = [
  { code: "fr", language: "fr-FR", name: "Français" },
  { code: "en", language: "en-GB", name: "English" },
] as const;

export type LocaleCode = (typeof LOCALES)[number]["code"];
export const DEFAULT_LOCALE: LocaleCode = "fr";

/** Schéma des messages : le catalogue français fait référence, l'anglais doit le suivre. */
export type MessageSchema = typeof fr;
