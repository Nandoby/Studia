import { expect, test } from "@playwright/test";
import { en, expectNoA11yViolations, fr, gotoHydrated } from "./fixtures.ts";

const PAGES = [
  { name: "accueil (fr)", path: "/", title: fr.home.title },
  { name: "accueil (en)", path: "/en", title: en.home.title },
  { name: "design system", path: "/design-system", title: fr.designSystem.title },
  { name: "connexion", path: "/connexion", title: fr.auth.signIn.title },
  { name: "page 404", path: "/cette-page-n-existe-pas", title: fr.errors.notFoundTitle },
];

// Les deux thèmes : les contrastes sont testés en unitaire (CONTRAST_PAIRS), ici on vérifie
// la page réellement rendue, avec le thème qui suit `prefers-color-scheme`.
for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accessibilité, thème ${colorScheme}`, () => {
    test.use({ colorScheme });

    for (const { name, path, title } of PAGES) {
      test(`${name} : aucune violation WCAG 2.2 AA détectée`, async ({ page }) => {
        await gotoHydrated(page, path);
        // Garde-fou : axe ne doit pas valider une page vide ou la mauvaise page.
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
        await expectNoA11yViolations(page);
      });
    }
  });
}
