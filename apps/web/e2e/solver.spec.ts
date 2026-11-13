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

// --- Exercice guidé par le tuteur (STU-024) : même principe, API simulée dans le navigateur.
const reply = (markdown: string, index: number, kind: "reply" | "solved" = "reply"): SseEvent[] => [
  { type: "status", status: "running" },
  { type: "step", index, markdown, work: "", kind },
  { type: "done" },
];

/** Simule un exercice guidé : la création, puis une réponse du tuteur par message de l'élève. */
async function mockTutor(page: Page, turns: SseEvent[][]) {
  const ids = turns.map(() => randomUUID());
  const sent: unknown[] = [];
  const created = (i: number) => ({
    status: 202,
    json: { generationId: ids[i], streamUrl: `/v1/generations/${ids[i]}/stream` },
  });
  await page.route("**/v1/generations", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill(created(0));
  });
  await page.route(`**/v1/generations/${ids[0]}/replies`, (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill(created(sent.length - 1));
  });
  for (const [i, events] of turns.entries()) {
    await page.route(`**/v1/generations/${ids[i]}/stream`, (route) =>
      route.fulfill({ status: 200, contentType: "text/event-stream", body: sse(events) }),
    );
  }
  return sent;
}

test("tuteur : Studia questionne, l'élève répond, jusqu'à la réponse", async ({ page }) => {
  const sent = await mockTutor(page, [
    reply("Par quoi commencerais-tu ?", 0),
    reply("Oui, $3x = 15$. Et ensuite ?", 1),
    reply("Bravo, $x = 5$ !", 2, "solved"),
  ]);
  await openSolver(page);

  await page.getByLabel(fr.solver.inputLabel).fill(STATEMENT);
  await page.getByRole("radio", { name: fr.solver.modeGuide }).check();
  await page.getByRole("checkbox", { name: fr.solver.exam }).check();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: fr.solver.submitGuide }).click();

  await expect(page.getByText("Par quoi commencerais-tu ?")).toBeVisible();
  await expect(page.getByText(fr.solver.tutor.examBadge)).toBeVisible();
  expect(sent[0]).toEqual({ type: "tutor", input: STATEMENT, exam: true });

  // Réponse vide : l'erreur est rattachée au champ.
  const field = page.getByLabel(fr.solver.tutor.replyLabel);
  await page.getByRole("button", { name: fr.solver.tutor.send }).click();
  await expect(page.getByText(fr.solver.tutor.missing)).toBeVisible();

  await field.fill("J'enlève 5 des deux côtés");
  await field.press("Enter");
  await expect(page.getByText("J'enlève 5 des deux côtés")).toBeVisible();
  await expect(page.getByText("Et ensuite ?")).toBeVisible();
  await expect(field).toHaveValue("");
  expect(sent[1]).toEqual({ input: "J'enlève 5 des deux côtés" });
  await expectNoA11yViolations(page);

  await field.fill("x = 5");
  await page.getByRole("button", { name: fr.solver.tutor.send }).click();
  await expect(page.getByText(fr.solver.tutor.solved)).toBeVisible();
  await expect(page.getByLabel(fr.solver.tutor.replyLabel)).toBeHidden();
  await expect(page.locator(".katex")).toHaveCount(2);

  await page.getByRole("button", { name: fr.solver.restart }).click();
  await expect(page.getByLabel(fr.solver.inputLabel)).toBeFocused();
});

test("tuteur : une réponse qui n'arrive pas rend son message à l'élève", async ({ page }) => {
  await mockTutor(page, [
    reply("Par quoi commencerais-tu ?", 0),
    [{ type: "error", code: "invalid_output", message: "" }],
  ]);
  await openSolver(page);
  await page.getByLabel(fr.solver.inputLabel).fill(STATEMENT);
  await page.getByRole("radio", { name: fr.solver.modeGuide }).check();
  await page.getByRole("button", { name: fr.solver.submitGuide }).click();
  await expect(page.getByText("Par quoi commencerais-tu ?")).toBeVisible();
  await expect(page.getByText(fr.solver.tutor.examBadge)).toBeHidden();

  const field = page.getByLabel(fr.solver.tutor.replyLabel);
  await field.fill("x = 4");
  await page.getByRole("button", { name: fr.solver.tutor.send }).click();
  await expect(page.getByText(fr.solver.tutor.errors.reply)).toBeVisible();
  await expect(field).toHaveValue("x = 4");
});

test("tuteur : la limite de messages ferme la saisie", async ({ page }) => {
  const sent = await mockTutor(page, [reply("Par quoi commencerais-tu ?", 0)]);
  await openSolver(page);
  await page.getByLabel(fr.solver.inputLabel).fill(STATEMENT);
  await page.getByRole("radio", { name: fr.solver.modeGuide }).check();
  await page.getByRole("button", { name: fr.solver.submitGuide }).click();
  await expect(page.getByText("Par quoi commencerais-tu ?")).toBeVisible();

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route("**/replies", (route) =>
    route.fulfill({ status: 409, json: { error: "conversation_full" } }),
  );
  await page.getByLabel(fr.solver.tutor.replyLabel).fill("x = 5");
  await page.getByRole("button", { name: fr.solver.tutor.send }).click();
  await expect(page.getByText(fr.solver.tutor.full)).toBeVisible();
  await expect(page.getByLabel(fr.solver.tutor.replyLabel)).toBeHidden();
  expect(sent).toHaveLength(1);
});

// --- Modération et limite de débit (STU-086).
async function mockFailure(page: Page, code: string) {
  const generationId = randomUUID();
  const streamUrl = `/v1/generations/${generationId}/stream`;
  await page.route("**/v1/generations", (route) =>
    route.fulfill({ status: 202, json: { generationId, streamUrl } }),
  );
  await page.route(`**${streamUrl}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: sse([
        { type: "status", status: "running" },
        { type: "error", code, message: "" },
      ]),
    }),
  );
}

test("modération : un élève en détresse voit un message de soutien et les numéros d'aide", async ({
  page,
}) => {
  await mockFailure(page, "distress");
  await openSolver(page);
  await page.getByLabel(fr.solver.inputLabel).fill("un texte qui n'est pas un exercice");
  await page.getByRole("button", { name: fr.solver.submit }).click();

  await expect(page.getByRole("heading", { name: fr.solver.help.title })).toBeVisible();
  for (const number of ["3114", "119", "3018"]) {
    await expect(page.getByRole("link", { name: number, exact: true })).toHaveAttribute(
      "href",
      `tel:${number}`,
    );
  }
  // Ni message d'erreur, ni étape : seulement l'aide et la possibilité de reprendre.
  await expect(page.getByText(fr.solver.errors.interrupted)).toBeHidden();
  await expect(page.getByRole("button", { name: fr.solver.restart })).toBeVisible();
  await expectNoA11yViolations(page);
});

test("modération : un contenu refusé reçoit un refus neutre", async ({ page }) => {
  await mockFailure(page, "moderated");
  await openSolver(page);
  await page.getByLabel(fr.solver.inputLabel).fill("un texte refusé");
  await page.getByRole("button", { name: fr.solver.submit }).click();

  await expect(page.getByText(fr.solver.errors.moderated)).toBeVisible();
  await expect(page.getByRole("heading", { name: fr.solver.help.title })).toBeHidden();
});

test("tuteur : un message écarté par la modération n'est pas rendu à l'élève", async ({ page }) => {
  await mockTutor(page, [
    reply("Par quoi commencerais-tu ?", 0),
    [{ type: "error", code: "distress", message: "" }],
  ]);
  await openSolver(page);
  await page.getByLabel(fr.solver.inputLabel).fill(STATEMENT);
  await page.getByRole("radio", { name: fr.solver.modeGuide }).check();
  await page.getByRole("button", { name: fr.solver.submitGuide }).click();
  await expect(page.getByText("Par quoi commencerais-tu ?")).toBeVisible();

  const field = page.getByLabel(fr.solver.tutor.replyLabel);
  await field.fill("un message de détresse");
  await page.getByRole("button", { name: fr.solver.tutor.send }).click();

  await expect(page.getByRole("heading", { name: fr.solver.help.title })).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(page.getByText("un message de détresse")).toBeHidden();
  // L'exercice peut reprendre ensuite.
  await expect(field).toBeEditable();
  await expectNoA11yViolations(page);
});

test("limite de débit : l'élève est invité à patienter", async ({ page }) => {
  await page.route("**/v1/generations", (route) =>
    route.fulfill({ status: 429, json: { error: "rate_limited" } }),
  );
  await openSolver(page);
  await page.getByLabel(fr.solver.inputLabel).fill(STATEMENT);
  await page.getByRole("button", { name: fr.solver.submit }).click();
  await expect(page.getByText(fr.solver.errors.rate_limited)).toBeVisible();
});
