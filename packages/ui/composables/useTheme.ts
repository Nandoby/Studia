import type { ThemePreference } from "../components/UiThemeSwitch.vue";

/** Cookie de préférence posé à la demande de l'utilisateur : fonctionnel, sans consentement. */
export const THEME_COOKIE = "studia_theme";

const PREFERENCES: readonly ThemePreference[] = ["system", "light", "dark"];

/**
 * Préférence de thème partagée SSR/client : lue dans un cookie pour éviter un flash au
 * chargement, appliquée via `data-theme` sur <html>. « system » laisse le CSS suivre
 * `prefers-color-scheme`.
 */
export function useTheme() {
  const cookie = useCookie<ThemePreference>(THEME_COOKIE, {
    default: () => "system",
    sameSite: "lax",
    secure: !import.meta.dev,
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  if (!PREFERENCES.includes(cookie.value)) cookie.value = "system";

  useHead({
    htmlAttrs: {
      "data-theme": computed(() => (cookie.value === "system" ? undefined : cookie.value)),
    },
  });

  return { preference: cookie };
}
