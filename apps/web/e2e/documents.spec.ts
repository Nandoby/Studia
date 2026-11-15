import { expect, test, type Page, type Route } from "@playwright/test";
import { expectNoA11yViolations, fr, waitHydrated } from "./fixtures.ts";
import { declareBirth, newEmail, signIn, thisYear } from "./journeys.ts";

// Dépôt de fichiers (STU-016, ADR-0011), de bout en bout : annonce à l'API, envoi direct du
// navigateur au stockage S3 local (docker-compose), contrôle par l'API. Rien n'est simulé.

/** Image PNG d'un pixel : le contrôle de l'API lit les premiers octets du fichier. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==",
  "base64",
);

const named = (message: string, name: string) => message.replace("{name}", name);

async function openDocuments(page: Page) {
  await signIn(page, newEmail());
  await declareBirth(page, thisYear - 20);
  await page.getByRole("link", { name: fr.auth.space.upload }).click();
  await expect(page.getByRole("heading", { level: 1, name: fr.documents.title })).toBeVisible();
  await waitHydrated(page);
  await expect(page.getByText(fr.documents.list.empty)).toBeVisible();
}

const pick = (page: Page, name: string, mimeType: string, buffer: Buffer) =>
  page.getByTestId("fichiers").setInputFiles({ name, mimeType, buffer });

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

// Lecture du cours (STU-018). Le worker ne tourne pas pendant ces tests : la photo déposée reste
// « en cours de lecture », puis la fin de la lecture est jouée en modifiant les réponses de l'API.
const COURSE = [
  "# Théorème de Pythagore",
  "",
  "Dans un triangle rectangle : $a^2 + b^2 = c^2$",
  "",
  "<img src=x onerror=\"document.title='piraté'\">",
  "",
  "| Côté | Longueur |",
  "| --- | --- |",
  "| AB | 3 cm |",
].join("\n");

async function finishReading(page: Page, patch: Record<string, unknown>) {
  const patched = (doc: Record<string, unknown>) => ({ ...doc, ...patch });
  // Une relecture de la liste peut être en vol quand le test se termine : son échec est ignoré.
  const quietly = (handle: (route: Route) => Promise<unknown>) => (route: Route) =>
    handle(route).catch(() => undefined);
  await page.route(
    /\/v1\/documents$/,
    quietly(async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      const body = (await response.json()) as { documents: Record<string, unknown>[] };
      await route.fulfill({ json: { documents: body.documents.map(patched) } });
    }),
  );
  await page.route(
    /\/v1\/documents\/[0-9a-f-]{36}$/,
    quietly(async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      await route.fulfill({ json: patched((await response.json()) as Record<string, unknown>) });
    }),
  );
  await page.route(
    /\/v1\/documents\/[0-9a-f-]{36}\/pages$/,
    quietly((route) => route.fulfill({ json: { pages: [{ index: 0, text: COURSE }] } })),
  );
}

async function readCourse(page: Page) {
  await openDocuments(page);
  await pick(page, "pythagore.png", "image/png", PNG);
  const row = page.getByRole("listitem").filter({ hasText: "pythagore" });
  // Réponse réelle de l'API : la photo reçue attend sa lecture.
  await expect(row).toContainText(fr.documents.reading.pending);

  await finishReading(page, { reading: "ready", readingError: null });
  const open = page.getByRole("link", {
    name: named(fr.documents.reading.openName, "pythagore"),
  });
  // La liste se met à jour toute seule, et la fin de la lecture est annoncée.
  await expect(open).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByText(named(fr.documents.reading.readyAnnounce, "pythagore")),
  ).toBeAttached();
  await expect(row).toContainText(fr.documents.reading.ready);
  return open;
}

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

test("lecture : une photo illisible est expliquée, sans lien vers un texte", async ({ page }) => {
  await openDocuments(page);
  await pick(page, "floue.png", "image/png", PNG);
  const row = page.getByRole("listitem").filter({ hasText: "floue" });
  await expect(row).toContainText(fr.documents.reading.pending);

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
