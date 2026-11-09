import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";

/**
 * Layer Nuxt du design system (ADR-0006) : CSS (tokens, Tailwind, polices auto-hébergées),
 * composants `Ui*` et composable `useTheme` auto-importés dans l'application qui l'étend.
 */
export default defineNuxtConfig({
  css: [fileURLToPath(new URL("./assets/css/main.css", import.meta.url))],
  app: {
    head: {
      script: [
        {
          // Avant le premier rendu : active les animations d'entrée (main.css, `html.js`).
          // Si l'application n'a pas démarré après 4 s (script bloqué, réseau coupé), on les
          // retire pour que rien ne reste caché.
          innerHTML:
            "document.documentElement.classList.add('js');setTimeout(function(){if(!window.__studiaReady)document.documentElement.classList.remove('js')},4000)",
          tagPosition: "head",
        },
      ],
    },
  },
  vite: {
    plugins: [tailwindcss()],
  },
});
