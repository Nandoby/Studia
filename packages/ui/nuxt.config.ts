import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";

/**
 * Layer Nuxt du design system (ADR-0006) : CSS (tokens, Tailwind, polices auto-hébergées),
 * composants `Ui*` et composable `useTheme` auto-importés dans l'application qui l'étend.
 */
export default defineNuxtConfig({
  css: [fileURLToPath(new URL("./assets/css/main.css", import.meta.url))],
  vite: {
    plugins: [tailwindcss()],
  },
});
