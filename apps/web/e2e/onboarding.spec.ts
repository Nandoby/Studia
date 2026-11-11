import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations, fr, gotoHydrated, waitHydrated } from "./fixtures.ts";
import { guardianLinkFor, magicLinkFor, revokeLinkFor } from "./outbox.ts";

const newEmail = () => `e2e-${randomUUID()}@example.test`;
const thisYear = new Date().getUTCFullYear();

/** Connexion par lien magique, jusqu'à l'espace. */
async function signIn(page: Page, email: string) {
  await gotoHydrated(page, "/connexion");
  await page.getByLabel(fr.auth.signIn.emailLabel).fill(email);
  await page.getByRole("button", { name: fr.auth.signIn.submit }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: fr.auth.signIn.sentTitle }),
  ).toBeVisible();
  await page.goto(await magicLinkFor(email));
  await expect(page).toHaveURL((url) => url.pathname === "/espace");
  await waitHydrated(page);
}

async function declareBirth(page: Page, year: number) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.auth.age.title);
  await page.getByLabel(fr.auth.age.month).selectOption("1");
  await page.getByLabel(fr.auth.age.year).selectOption(String(year));
  await page.getByRole("button", { name: fr.auth.age.submit }).click();
  // Déclaration irréversible : relecture avant l'envoi (WCAG 3.3.4).
  await expect(page.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(page.getByRole("heading", { level: 2 })).toContainText(String(year));
  await page.getByRole("button", { name: fr.auth.age.reviewConfirm }).click();
}

test("élève de moins de 15 ans : âge, demande au parent, accord, accès complet", async ({
  page,
  browser,
}) => {
  const student = newEmail();
  const parent = newEmail();

  await signIn(page, student);
  await expectNoA11yViolations(page);
  await declareBirth(page, thisYear - 12);

  const guardianTitle = page.getByRole("heading", { level: 1, name: fr.auth.guardian.title });
  await expect(guardianTitle).toBeFocused();
  await expectNoA11yViolations(page);

  // Sa propre adresse est refusée par l'API.
  const field = page.getByLabel(fr.auth.guardian.emailLabel);
  await field.fill(student);
  await page.getByRole("button", { name: fr.auth.guardian.submit }).click();
  await expect(page.getByText(fr.auth.guardian.isStudent)).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");

  await field.fill(parent);
  await page.getByRole("button", { name: fr.auth.guardian.submit }).click();
  await expect(page.getByRole("heading", { level: 1, name: fr.auth.waiting.title })).toBeFocused();
  await expectNoA11yViolations(page);

  // Pas encore confirmé : la vérification le dit.
  await page.getByRole("button", { name: fr.auth.waiting.check }).click();
  await expect(page.getByText(fr.auth.waiting.stillPending)).toBeVisible();

  // Le parent ouvre le lien dans son propre navigateur, sans session.
  const parentContext = await browser.newContext();
  const parentPage = await parentContext.newPage();
  await parentPage.goto(await guardianLinkFor(parent));
  const masked = `${student[0]}***@example.test`;
  await expect(parentPage.getByText(masked)).toBeVisible();
  await expectNoA11yViolations(parentPage);
  await parentPage.getByRole("button", { name: fr.consent.confirm }).click();
  await expect(
    parentPage.getByRole("heading", { level: 1, name: fr.consent.grantedTitle }),
  ).toBeFocused();
  await expectNoA11yViolations(parentPage);

  await page.getByRole("button", { name: fr.auth.waiting.check }).click();
  await expect(page.getByRole("heading", { level: 1, name: fr.auth.space.title })).toBeFocused();
  await expect(page.getByText(fr.auth.space.ready)).toBeVisible();

  // Le parent retire son accord depuis l'email de confirmation (STU-062) : effet immédiat.
  await parentPage.goto(await revokeLinkFor(parent));
  await expect(parentPage.getByText(masked)).toBeVisible();
  // Le jeton quitte la barre d'adresse dès sa lecture.
  await expect(parentPage).toHaveURL((url) => url.hash === "");
  await expectNoA11yViolations(parentPage);
  await parentPage.getByRole("button", { name: fr.revoke.confirm }).click();
  await expect(
    parentPage.getByRole("heading", { level: 1, name: fr.revoke.revokedTitle }),
  ).toBeFocused();
  await parentContext.close();

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.auth.guardian.title);
});

test("élève de 15 ans ou plus : accès complet dès la déclaration d'âge", async ({ page }) => {
  await signIn(page, newEmail());

  // Sans choix : chaque liste signale ce qui manque, le focus va au premier champ vide.
  await page.getByRole("button", { name: fr.auth.age.submit }).click();
  await expect(page.getByLabel(fr.auth.age.month)).toBeFocused();
  await expect(page.getByLabel(fr.auth.age.month)).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText(fr.auth.age.missingYear)).toBeVisible();

  // « Modifier » ramène au formulaire, sur le mois.
  await page.getByLabel(fr.auth.age.month).selectOption("1");
  await page.getByLabel(fr.auth.age.year).selectOption(String(thisYear - 30));
  await page.getByRole("button", { name: fr.auth.age.submit }).click();
  await page.getByRole("button", { name: fr.auth.age.reviewEdit }).click();
  await expect(page.getByLabel(fr.auth.age.month)).toBeFocused();

  await declareBirth(page, thisYear - 17);
  await expect(page.getByRole("heading", { level: 1, name: fr.auth.space.title })).toBeFocused();
  await expect(page.getByText(fr.auth.space.ready)).toBeVisible();
});

test("lien de consentement incomplet : message clair, aucun appel à l'API", async ({ page }) => {
  let called = false;
  await page.route("**/v1/guardian-consents/**", (route) => {
    called = true;
    return route.abort();
  });
  await gotoHydrated(page, "/consentement-parental#token=trop-court");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.consent.invalidTitle);
  expect(called).toBe(false);
  await expectNoA11yViolations(page);
});

test("lien de consentement inconnu : même message qu'un lien expiré", async ({ page }) => {
  await gotoHydrated(page, `/consentement-parental#token=${"A".repeat(43)}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.consent.invalidTitle);
});
