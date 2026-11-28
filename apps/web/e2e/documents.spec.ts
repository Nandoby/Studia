import { expect, test } from "@playwright/test";
import { finishReading, named, openDocuments, pick, PNG, readCourse } from "./course.ts";
import { expectNoA11yViolations, fr, waitHydrated } from "./fixtures.ts";

// Dépôt de fichiers (STU-016, ADR-0011), de bout en bout : annonce à l'API, envoi direct du
// navigateur au stockage S3 local (docker-compose), contrôle par l'API. Rien n'est simulé.

test("dépôt : une image est envoyée, contrôlée, listée puis supprimée", async ({ page }) => {
  await openDocuments(page);
  await expectNoA11yViolations(page);

  // Le bouton ouvre le sélecteur de fichiers du système.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: fr.documents.drop.choose }).click();
  await (
    await chooser
  ).setFiles({ name: "cours de maths.png", mimeType: "image/png", buffer: PNG });

  const received = page.getByRole("listitem").filter({ hasText: "cours de maths" });
  await expect(received).toContainText(fr.documents.list.kindImage);
  await expect(page.getByText(fr.documents.list.empty)).toBeHidden();
  await expect(
    page.getByText(named(fr.documents.uploads.received, "cours de maths.png")),
  ).toBeAttached();
  await expectNoA11yViolations(page);

  // Après un rechargement, le document vient de l'API.
  await page.reload();
  await waitHydrated(page);
  await expect(received).toBeVisible();

  // Suppression en deux temps : la confirmation prend le focus, « Garder » le rend.
  const title = "cours de maths";
  const deleteButton = page.getByRole("button", {
    name: named(fr.documents.list.deleteName, title),
  });
  const confirmButton = page.getByRole("button", {
    name: named(fr.documents.list.confirmName, title),
  });
  await deleteButton.click();
  await expect(confirmButton).toBeFocused();
  await page.getByRole("button", { name: named(fr.documents.list.keepName, title) }).click();
  await expect(deleteButton).toBeFocused();
  await deleteButton.click();
  await confirmButton.click();
  await expect(page.getByText(fr.documents.list.empty)).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: fr.documents.list.title }),
  ).toBeFocused();

  await page.reload();
  await waitHydrated(page);
  await expect(page.getByText(fr.documents.list.empty)).toBeVisible();
});

test("dépôt : un fichier refusé est expliqué, rien n'est gardé", async ({ page }) => {
  await openDocuments(page);

  // Type refusé avant tout envoi, ici par glisser-déposer.
  await page.getByTestId("depot").evaluate((zone) => {
    const data = new DataTransfer();
    data.items.add(new File(["bonjour"], "notes.txt", { type: "text/plain" }));
    for (const type of ["dragover", "drop"]) {
      zone.dispatchEvent(
        new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }),
      );
    }
  });
  const refused = page.getByRole("listitem").filter({ hasText: "notes.txt" });
  await expect(refused).toContainText(fr.documents.errors.unsupported_type);
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: named(fr.documents.uploads.dismissName, "notes.txt") })
    .click();
  await expect(refused).toBeHidden();

  // Faux PNG : le type annoncé passe, le contrôle des premiers octets par l'API le refuse.
  await pick(page, "faux.png", "image/png", Buffer.from("<html><script>alert(1)</script></html>"));
  await expect(page.getByRole("listitem").filter({ hasText: "faux.png" })).toContainText(
    fr.documents.errors.unsupported_type,
  );
  await page.reload();
  await waitHydrated(page);
  await expect(page.getByText(fr.documents.list.empty)).toBeVisible();
});

test("dépôt : un envoi annulé ne laisse rien", async ({ page }) => {
  await openDocuments(page);
  // L'envoi au stockage est retenu, le temps d'annuler.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/incoming\//, async (route) => {
    await held;
    await route.abort().catch(() => undefined);
  });

  await pick(page, "brouillon.png", "image/png", PNG);
  const row = page.getByRole("listitem").filter({ hasText: "brouillon.png" });
  await expect(row.getByRole("progressbar")).toBeVisible();
  await expectNoA11yViolations(page);

  // Le dépôt annoncé est retiré de l'API : il ne compte plus parmi les dépôts en attente.
  const discarded = page.waitForResponse(
    (response) => response.request().method() === "DELETE" && response.status() === 204,
  );
  await page
    .getByRole("button", { name: named(fr.documents.uploads.cancelName, "brouillon.png") })
    .click();
  await discarded;
  release();
  await expect(row).toBeHidden();
  // La ligne a disparu : le focus repart du bouton de dépôt.
  await expect(page.getByRole("button", { name: fr.documents.drop.choose })).toBeFocused();

  await page.reload();
  await waitHydrated(page);
  await expect(page.getByText(fr.documents.list.empty)).toBeVisible();
});

test("lecture : la photo est lue, son texte s'affiche avec ses formules", async ({ page }) => {
  const open = await readCourse(page);
  await expectNoA11yViolations(page);
  await open.click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("pythagore");
  await expect(page.getByText(fr.documents.text.lead)).toBeVisible();
  const text = page.getByRole("article");
  // Le titre de la page reste le seul de premier niveau : ceux du cours descendent d'un cran.
  await expect(
    text.getByRole("heading", { level: 2, name: "Théorème de Pythagore" }),
  ).toBeVisible();
  await expect(text.locator(".katex").first()).toBeVisible();
  await expect(text.getByRole("cell", { name: "3 cm" })).toBeVisible();
  // Le texte lu est une donnée non fiable : aucune balise n'en sort.
  await expect(text.locator("img")).toHaveCount(0);
  expect(await page.title()).not.toContain("piraté");
  await expectNoA11yViolations(page);

  await page.getByRole("link", { name: fr.documents.text.back }).click();
  await expect(page.getByRole("heading", { level: 1, name: fr.documents.title })).toBeVisible();
});

test("lecture : la photo du cours s'affiche avec le texte lu (STU-098)", async ({ page }) => {
  const open = await readCourse(page);
  // Le worker ne tourne pas : la photo, servie par l'API une fois lue, est jouée ici.
  await page.route(/\/v1\/documents\/[0-9a-f-]{36}\/file$/, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG }),
  );
  await open.click();
  const photo = page.getByTestId("photo");
  await expect(photo).toBeVisible();
  await expect(photo).toHaveAttribute(
    "alt",
    fr.documents.photo.alt.replace("{title}", "pythagore"),
  );
  await expect(page.getByText(fr.documents.photo.caption)).toBeVisible();
  await expectNoA11yViolations(page);
});

test("lecture : les illustrations du cours s'affichent sous leur page (STU-101)", async ({
  page,
}) => {
  const open = await readCourse(page);
  // Le worker ne tourne pas : la liste et les images des illustrations sont jouées ici.
  const label = "Triangle rectangle <img src=x onerror=\"document.title='piraté'\">";
  const figure = (index: number, decorative: boolean) => ({
    index,
    page: 0,
    label: decorative ? "Petite étoile" : label,
    decorative,
    width: 40,
    height: 30,
  });
  await page.route(/\/v1\/documents\/[0-9a-f-]{36}\/figures$/, (route) =>
    route.fulfill({ json: { figures: [figure(1, false), figure(2, true)] } }),
  );
  await page.route(/\/v1\/documents\/[0-9a-f-]{36}\/(file|figures\/\d+)$/, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG }),
  );
  await open.click();

  const figures = page.getByRole("region", { name: fr.documents.figures.heading });
  // La décoration reste sur la photo : seule l'illustration utile est montrée.
  await expect(figures.getByTestId("figure")).toHaveCount(1);
  await expect(figures.getByTestId("figure")).toBeVisible();
  // La description vient du modèle : texte alternatif seulement, jamais interprétée.
  await expect(figures.getByTestId("figure")).toHaveAttribute("alt", label);
  await expect(figures.getByRole("link")).toHaveAttribute("href", /\/figures\/1$/);
  expect(await page.title()).not.toContain("piraté");
  await expectNoA11yViolations(page);
});

test("lecture : sans photo disponible, seul le texte lu s'affiche", async ({ page }) => {
  // API réelle : la lecture jouée n'est pas finie en base, la photo n'est donc pas servie.
  await (await readCourse(page)).click();
  await expect(page.getByRole("article")).toBeVisible();
  await expect(page.getByTestId("photo")).toHaveCount(0);
});

test("lecture : une photo illisible est expliquée, sans lien vers un texte", async ({ page }) => {
  await openDocuments(page);
  await pick(page, "floue.png", "image/png", PNG);
  const row = page.getByRole("listitem").filter({ hasText: "floue" });
  // Annonce, envoi au stockage et contrôle réels : plus de marge que pour un simple affichage.
  await expect(row).toContainText(fr.documents.reading.pending, { timeout: 15_000 });

  await finishReading(page, { reading: "failed", readingError: "unreadable" });
  await expect(row).toContainText(fr.documents.reading.failed.unreadable, { timeout: 15_000 });
  await expect(row.getByRole("link")).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test("lecture : le texte d'un document inconnu n'existe pas", async ({ page }) => {
  await openDocuments(page);
  await page.goto("/documents/00000000-0000-4000-8000-000000000000");
  await expect(page.getByText(fr.documents.text.notFound)).toBeVisible();
  await expectNoA11yViolations(page);
});

test.describe("dépôt, thème sombre", () => {
  test.use({ colorScheme: "dark" });

  test("aucune violation WCAG 2.2 AA avec un document reçu et un refus", async ({ page }) => {
    await openDocuments(page);
    await pick(page, "schéma.png", "image/png", PNG);
    await expect(page.getByRole("listitem").filter({ hasText: "schéma" })).toContainText(
      fr.documents.list.kindImage,
    );
    await pick(page, "notes.txt", "text/plain", Buffer.from("bonjour"));
    await expect(page.getByRole("listitem").filter({ hasText: "notes.txt" })).toContainText(
      fr.documents.errors.unsupported_type,
    );
    await expectNoA11yViolations(page);
  });

  test("aucune violation WCAG 2.2 AA sur le texte lu d'un cours", async ({ page }) => {
    await (await readCourse(page)).click();
    await expect(page.getByRole("article").locator(".katex").first()).toBeVisible();
    await expectNoA11yViolations(page);
  });
});
