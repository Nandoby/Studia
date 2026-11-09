import { expect, test } from "@playwright/test";
import { en, fr, gotoHydrated, LOCALE_CASES } from "./fixtures.ts";

const pathIs = (pathname: string) => (url: URL) => url.pathname === pathname;

for (const { code, path, lang, messages } of LOCALE_CASES) {
  test.describe(`accueil (${code})`, () => {
    test("est rendu côté serveur dans la bonne langue", async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);

      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page).toHaveTitle(messages.home.metaTitle);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(messages.home.title);
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        "content",
        messages.home.metaDescription,
      );
    });

    test("annonce les autres langues aux moteurs (hreflang)", async ({ page }) => {
      await page.goto(path);
      const alternates = page.locator('head link[rel="alternate"][hreflang]');
      await expect(alternates.and(page.locator('[hreflang="fr-FR"]'))).toHaveAttribute(
        "href",
        "https://studia.example",
      );
      await expect(alternates.and(page.locator('[hreflang="en-GB"]'))).toHaveAttribute(
        "href",
        "https://studia.example/en",
      );
    });
  });
}

test("le sélecteur de langue passe du français à l'anglais et retour", async ({ page }) => {
  await gotoHydrated(page, "/");
  await page.getByRole("link", { name: "English" }).click();

  await expect(page).toHaveURL(pathIs("/en"));
  await expect(page.locator("html")).toHaveAttribute("lang", "en-GB");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.home.title);

  await page.getByRole("link", { name: "Français" }).click();
  await expect(page).toHaveURL(pathIs("/"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.home.title);
});

test("le lien d'évitement est le premier élément focalisable et mène au contenu", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "navigation clavier : bureau uniquement");
  await gotoHydrated(page, "/");

  await page.keyboard.press("Tab");
  const skipLink = page.getByRole("link", { name: fr.app.skipToContent });
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();

  await page.keyboard.press("Enter");
  await expect(page.locator("main#contenu")).toBeFocused();
});

test("le thème choisi est appliqué et conservé au rechargement", async ({ page }) => {
  await gotoHydrated(page, "/");
  const html = page.locator("html");
  const dark = page.getByRole("radio", { name: fr.theme.dark });
  await expect(html).not.toHaveAttribute("data-theme", /.*/);

  // La radio est masquée visuellement (sr-only) : on clique son libellé, comme un utilisateur.
  await page.locator("label").filter({ has: dark }).click();
  await expect(dark).toBeChecked();
  await expect(html).toHaveAttribute("data-theme", "dark");

  // Le cookie est relu côté serveur : pas de flash clair au rechargement.
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(dark).toBeChecked();
});

test("une page inconnue répond 404 et propose de revenir à l'accueil", async ({ page }) => {
  const response = await gotoHydrated(page, "/cette-page-n-existe-pas");
  expect(response?.status()).toBe(404);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.errors.notFoundTitle);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");

  await page.getByRole("link", { name: fr.errors.backHome }).click();
  await expect(page).toHaveURL(pathIs("/"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.home.title);
});

test("la vitrine du design system n'est pas indexée", async ({ page }) => {
  await page.goto("/design-system");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("la copie révèle les étapes une à une, à partir de la question", async ({ page }) => {
  const copie = fr.home.copie;
  await gotoHydrated(page, "/");

  // Une seule question visible au départ ; les étapes suivantes restent cachées.
  await expect(page.getByText(copie.q1)).toBeVisible();
  await expect(page.getByText(copie.line1)).toBeHidden();
  await expect(page.getByText(copie.q2)).toBeHidden();

  await page.getByText(copie.q1).click();
  await expect(page.getByText(copie.line1)).toBeVisible();
  await expect(page.getByText(copie.note1)).toBeVisible();
  await expect(page.getByText(copie.q3)).toBeHidden();

  // Au clavier, comme une question de cours.
  await page.getByText(copie.q2).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(copie.line2)).toBeVisible();
  await page.getByText(copie.q3).click();
  await expect(page.getByText(copie.line3)).toBeVisible();

  // Tout est révélé : on peut recommencer, le focus revient à la première question.
  await page.getByRole("button", { name: copie.restart }).click();
  await expect(page.getByText(copie.line1)).toBeHidden();
  await expect(page.locator("summary", { hasText: copie.q1 })).toBeFocused();
});
