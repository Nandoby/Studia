import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { SseEvent } from "@studia/schemas";
import { expectNoA11yViolations, fr, waitHydrated } from "./fixtures.ts";
import { declareBirth, newEmail, signIn, thisYear } from "./journeys.ts";

// Le worker et le modèle ne tournent pas dans les E2E : la création et le flux d'une génération
// sont simulés au niveau du navigateur. Le contrat (événements SSE) est celui de l'API.
const STATEMENT = "Résous 3x + 5 = 20";
const EVENTS: SseEvent[] = [
  { type: "status", status: "running" },
  { type: "step", index: 0, markdown: "On isole le terme en x.", work: "$3x = 15$", kind: "step" },
  { type: "step", index: 1, markdown: "On divise les deux côtés par 3.", work: "", kind: "step" },
  { type: "step", index: 2, markdown: "$x = 5$", work: "", kind: "answer" },
  { type: "done" },
];

const sse = (events: SseEvent[]) =>
  events.map((e, i) => `id: ${i + 1}-0\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

async function openSolver(page: Page) {
  await signIn(page, newEmail());
  await declareBirth(page, thisYear - 20);
  await page.getByRole("link", { name: fr.auth.space.solve }).click();
  await expect(page.getByRole("heading", { level: 1, name: fr.solver.title })).toBeVisible();
  await waitHydrated(page);
}

test("solveur : la méthode d'abord, puis le calcul, puis la réponse", async ({ page }) => {
  const generationId = randomUUID();
  const streamUrl = `/v1/generations/${generationId}/stream`;
  await page.route("**/v1/generations", (route) =>
    route.fulfill({ status: 202, json: { generationId, streamUrl } }),
  );
  await page.route(`**${streamUrl}`, (route) =>
    route.fulfill({ status: 200, contentType: "text/event-stream", body: sse(EVENTS) }),
  );

  await openSolver(page);
  await expectNoA11yViolations(page);

  // Énoncé vide : l'erreur est rattachée au champ, qui reprend le focus.
  const field = page.getByLabel(fr.solver.inputLabel);
  await page.getByRole("button", { name: fr.solver.submit }).click();
  await expect(page.getByText(fr.solver.missing)).toBeVisible();
  await expect(field).toBeFocused();

  await field.fill(STATEMENT);
  await page.getByRole("button", { name: fr.solver.submit }).click();
  await expect(page.getByText(STATEMENT)).toBeVisible();

  // Rien n'est montré tant que l'élève n'a rien demandé.
  await expect(page.getByText("On isole le terme en x.")).toBeHidden();
  await page.getByRole("button", { name: fr.solver.firstHint }).click();
  await expect(page.getByText("On isole le terme en x.")).toBeVisible();
  await expect(page.locator(".katex")).toHaveCount(0);

  await page.getByRole("button", { name: fr.solver.showWork }).click();
  await expect(page.locator(".katex")).toHaveCount(1);

  // Étape sans calcul : on passe directement à la réponse.
  await page.getByRole("button", { name: fr.solver.nextHint }).click();
  await expect(page.getByText("On divise les deux côtés par 3.")).toBeVisible();
  await page.getByRole("button", { name: fr.solver.showAnswer }).click();
  await expect(page.getByRole("heading", { level: 2, name: fr.solver.answer })).toBeVisible();
  await expect(page.getByText(fr.solver.finished)).toBeVisible();
  await expect(page.locator(".katex")).toHaveCount(2);
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: fr.solver.restart }).click();
  await expect(page.getByLabel(fr.solver.inputLabel)).toBeFocused();
  await expect(page.getByLabel(fr.solver.inputLabel)).toHaveValue("");
});

test("solveur : plus d'explications ce mois-ci", async ({ page }) => {
  await page.route("**/v1/generations", (route) =>
    route.fulfill({ status: 402, json: { error: "insufficient_credits" } }),
  );
  await openSolver(page);
  await page.getByLabel(fr.solver.inputLabel).fill(STATEMENT);
  await page.getByRole("button", { name: fr.solver.submit }).click();
  await expect(page.getByText(fr.solver.errors.insufficient_credits)).toBeVisible();
  // L'énoncé saisi n'est pas perdu.
  await expect(page.getByLabel(fr.solver.inputLabel)).toHaveValue(STATEMENT);
});

test("solveur : une explication interrompue garde ce qui a été reçu", async ({ page }) => {
  const generationId = randomUUID();
  const streamUrl = `/v1/generations/${generationId}/stream`;
  await page.route("**/v1/generations", (route) =>
    route.fulfill({ status: 202, json: { generationId, streamUrl } }),
  );
  await page.route(`**${streamUrl}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: sse([...EVENTS.slice(0, 2), { type: "error", code: "truncated", message: "" }]),
    }),
  );
  await openSolver(page);
  await page.getByLabel(fr.solver.inputLabel).fill(STATEMENT);
  await page.getByRole("button", { name: fr.solver.submit }).click();
  await expect(page.getByText(fr.solver.errors.interrupted)).toBeVisible();
  await page.getByRole("button", { name: fr.solver.firstHint }).click();
  await expect(page.getByText("On isole le terme en x.")).toBeVisible();
});

test("solveur : réservé aux comptes dont l'accès est complet", async ({ page }) => {
  await signIn(page, newEmail());
  await page.goto("/exercice");
  await expect(page).toHaveURL((url) => url.pathname === "/espace");
});
