import { expect, type Page, type Route } from "@playwright/test";
import { fr, waitHydrated } from "./fixtures.ts";
import { declareBirth, newEmail, signIn, thisYear } from "./journeys.ts";

// Aides communes aux parcours qui partent d'un cours déposé (dépôt, lecture, quiz).

/** Image PNG d'un pixel : le contrôle de l'API lit les premiers octets du fichier. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==",
  "base64",
);

export const named = (message: string, name: string) => message.replace("{name}", name);

export async function openDocuments(page: Page) {
  await signIn(page, newEmail());
  await declareBirth(page, thisYear - 20);
  await page.getByRole("link", { name: fr.auth.space.upload }).click();
  await expect(page.getByRole("heading", { level: 1, name: fr.documents.title })).toBeVisible();
  await waitHydrated(page);
  await expect(page.getByText(fr.documents.list.empty)).toBeVisible();
}

export const pick = (page: Page, name: string, mimeType: string, buffer: Buffer) =>
  page.getByTestId("fichiers").setInputFiles({ name, mimeType, buffer });

// Lecture du cours (STU-018). Le worker ne tourne pas pendant ces tests : la photo déposée reste
// « en cours de lecture », puis la fin de la lecture est jouée en modifiant les réponses de l'API.
export const COURSE = [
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

export async function finishReading(page: Page, patch: Record<string, unknown>) {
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

export async function readCourse(page: Page) {
  await openDocuments(page);
  await pick(page, "pythagore.png", "image/png", PNG);
  const row = page.getByRole("listitem").filter({ hasText: "pythagore" });
  // Réponse réelle de l'API : la photo reçue attend sa lecture.
  // Annonce, envoi au stockage et contrôle réels : plus de marge que pour un simple affichage.
  await expect(row).toContainText(fr.documents.reading.pending, { timeout: 15_000 });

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
