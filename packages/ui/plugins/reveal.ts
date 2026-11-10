/**
 * Directive `v-reveal` (STU-069) : l'élément apparaît une seule fois quand il entre à l'écran.
 * `v-reveal="2"` décale l'apparition (rang dans une séquence). Le masquage initial n'existe que
 * sous `html.js` et sans mouvement réduit (main.css) : sans script, tout reste visible.
 */
import type { Directive } from "vue";

export default defineNuxtPlugin((nuxtApp) => {
  let observer: IntersectionObserver | null = null;

  function observe(el: HTMLElement) {
    if (typeof IntersectionObserver === "undefined") {
      el.setAttribute("data-in", "");
      return;
    }
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          // Attribut et non classe : Vue réécrit `class` aux mises à jour, pas cet attribut.
          entry.target.setAttribute("data-in", "");
          observer?.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.1 },
    );
    observer.observe(el);
  }

  const reveal: Directive<HTMLElement, number | undefined> = {
    // Attribut présent dès le rendu serveur : l'état masqué ne dépend pas de l'hydratation.
    getSSRProps: (binding) => ({
      "data-reveal": "",
      style: binding.value ? `--i: ${binding.value}` : undefined,
    }),
    mounted(el, binding) {
      el.setAttribute("data-reveal", "");
      if (binding.value) el.style.setProperty("--i", String(binding.value));
      observe(el);
    },
    unmounted(el) {
      observer?.unobserve(el);
    },
  };

  nuxtApp.vueApp.directive("reveal", reveal);

  // Signale au script de tête que l'application a démarré (voir nuxt.config.ts).
  if (import.meta.client) (window as Window & { __studiaReady?: boolean }).__studiaReady = true;
});
