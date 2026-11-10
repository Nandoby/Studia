import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import en from "@studia/i18n/locales/en.json" with { type: "json" };
import fr from "@studia/i18n/locales/fr.json" with { type: "json" };

/**
 * Les textes attendus viennent des catalogues : un test ne recopie jamais une chaîne de l'UI,
 * il vérifie que la bonne langue est rendue au bon endroit.
 */
export const LOCALE_CASES = [
  { code: "fr", path: "/", lang: "fr-FR", messages: fr, other: en },
  { code: "en", path: "/en", lang: "en-GB", messages: en, other: fr },
] as const;

export { en, fr };

/**
 * Ouvre une page et attend que Vue l'ait hydratée : avant, le HTML serveur est affiché mais
 * les interactions (v-model, clics) ne sont pas encore branchées.
 */
export async function gotoHydrated(page: Page, path: string) {
  const response = await page.goto(path);
  await page.waitForFunction(() => {
    const root = document.querySelector("#__nuxt") as { __vue_app__?: unknown } | null;
    return Boolean(root?.__vue_app__);
  });
  return response;
}

/** Critères vérifiés automatiquement : WCAG 2.2 niveaux A et AA (public mineur, ADR-0006). */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

export async function expectNoA11yViolations(page: Page): Promise<void> {
  // Contenu révélé au défilement (STU-069) : axe doit voir toute la page dans son état final,
  // une fois les entrées animées terminées (l'opacité en cours fausserait le contraste).
  await page.evaluate(async () => {
    for (const el of document.querySelectorAll("[data-reveal]")) el.setAttribute("data-in", "");
    await new Promise(requestAnimationFrame);
    await Promise.all(
      document
        .getAnimations()
        // Les animations sans fin (indicateur de chargement) ne se terminent jamais.
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    );
  });
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const summary = violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    targets: v.nodes.map((n) => n.target.join(" ")),
  }));
  expect(summary, "violations d'accessibilité (axe)").toEqual([]);
}
