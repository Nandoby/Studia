import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { fr, gotoHydrated, waitHydrated } from "./fixtures.ts";
import { magicLinkFor } from "./outbox.ts";

// Étapes communes à plusieurs parcours : connexion et déclaration d'âge.
export const newEmail = () => `e2e-${randomUUID()}@example.test`;
export const thisYear = new Date().getUTCFullYear();

/** Connexion par lien magique, jusqu'à l'espace. */
export async function signIn(page: Page, email: string) {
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

export async function declareBirth(page: Page, year: number) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.auth.age.title);
  await page.getByLabel(fr.auth.age.month).selectOption("1");
  await page.getByLabel(fr.auth.age.year).selectOption(String(year));
  await page.getByRole("button", { name: fr.auth.age.submit }).click();
  // Déclaration irréversible : relecture avant l'envoi (WCAG 3.3.4).
  await expect(page.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(page.getByRole("heading", { level: 2 })).toContainText(String(year));
  await page.getByRole("button", { name: fr.auth.age.reviewConfirm }).click();
}
