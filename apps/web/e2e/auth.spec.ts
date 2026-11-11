import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, fr, gotoHydrated } from "./fixtures.ts";
import { magicLinkFor } from "./outbox.ts";

const pathIs = (pathname: string) => (url: URL) => url.pathname === pathname;
const newEmail = () => `e2e-${randomUUID()}@example.test`;

test("connexion par lien magique, espace, puis déconnexion", async ({ page }) => {
  const email = newEmail();

  await gotoHydrated(page, "/");
  await page.getByRole("link", { name: fr.home.cta }).click();
  await expect(page).toHaveURL(pathIs("/connexion"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.auth.signIn.title);

  await page.getByLabel(fr.auth.signIn.emailLabel).fill(email);
  await page.getByRole("button", { name: fr.auth.signIn.submit }).click();

  const sent = page.getByRole("heading", { level: 1, name: fr.auth.signIn.sentTitle });
  await expect(sent).toBeFocused();
  await expect(page.getByText(email)).toBeVisible();
  await expectNoA11yViolations(page);

  // L'élève ouvre le lien reçu : session posée sur le domaine du site (relais, ADR-0007).
  await page.goto(await magicLinkFor(email));
  await expect(page).toHaveURL(pathIs("/espace"));
  // Nouveau compte : l'espace commence par la déclaration d'âge (STU-064).
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.auth.age.title);
  await expect(page.getByText(email)).toBeVisible();
  await expectNoA11yViolations(page);

  const cookies = await page.context().cookies();
  const session = cookies.find((c) => c.name === "studia.session_token");
  expect(session?.domain).toBe("127.0.0.1");
  expect(session?.httpOnly).toBe(true);

  // Déjà connecté : la page de connexion renvoie vers l'espace.
  await gotoHydrated(page, "/connexion");
  await expect(page).toHaveURL(pathIs("/espace"));

  await page.getByRole("button", { name: fr.auth.space.signOut }).click();
  await expect(page).toHaveURL(pathIs("/"));

  // Session invalidée : l'espace redemande une connexion, y compris au rendu serveur.
  await page.goto("/espace");
  await expect(page).toHaveURL(pathIs("/connexion"));
});

test("un lien magique invalide ramène à la connexion avec un message", async ({ page }) => {
  const params = new URLSearchParams({
    token: "jeton-invalide",
    callbackURL: "/espace",
    errorCallbackURL: "/connexion",
  });
  await page.goto(`/api/auth/magic-link/verify?${params}`);

  await expect(page).toHaveURL(pathIs("/connexion"));
  await expect(page.getByText(fr.auth.signIn.linkInvalid)).toBeVisible();
  await expect(page.context().cookies()).resolves.not.toContainEqual(
    expect.objectContaining({ name: "studia.session_token" }),
  );
});

test("l'espace est réservé aux élèves connectés", async ({ page }) => {
  const response = await page.goto("/espace");
  await expect(page).toHaveURL(pathIs("/connexion"));
  // Redirection décidée au rendu serveur, sans afficher l'espace.
  expect(response?.request().redirectedFrom()?.url()).toMatch(/\/espace$/);
});

test("une adresse incomplète est signalée sans appeler le serveur", async ({ page }) => {
  let called = false;
  await page.route("**/api/auth/sign-in/magic-link", (route) => {
    called = true;
    return route.abort();
  });
  await gotoHydrated(page, "/connexion");

  const field = page.getByLabel(fr.auth.signIn.emailLabel);
  await field.fill("eleve@");
  await page.getByRole("button", { name: fr.auth.signIn.submit }).click();

  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toBeFocused();
  await expect(page.getByText(fr.auth.signIn.invalidEmail)).toBeVisible();
  expect(called).toBe(false);
});

test("trop de demandes : message clair, le formulaire reste utilisable", async ({ page }) => {
  await page.route("**/api/auth/sign-in/magic-link", (route) =>
    route.fulfill({ status: 429, json: { message: "Too many requests" } }),
  );
  await gotoHydrated(page, "/connexion");

  await page.getByLabel(fr.auth.signIn.emailLabel).fill(newEmail());
  await page.getByRole("button", { name: fr.auth.signIn.submit }).click();

  await expect(page.getByText(fr.auth.signIn.rateLimited)).toBeVisible();
  await expect(page.getByRole("button", { name: fr.auth.signIn.submit })).toBeEnabled();
});

test.describe("relais vers l'API (ADR-0007)", () => {
  test("refuse un corps trop gros avant de l'envoyer à l'API", async ({ request }) => {
    const res = await request.post("/v1/me/age", {
      headers: { origin: "http://127.0.0.1" },
      data: "x".repeat(100 * 1024),
    });
    expect(res.status()).toBe(413);
  });

  test("les réponses de l'API ne sont jamais mises en cache", async ({ request }) => {
    const res = await request.get("/v1/me");
    expect(res.status()).toBe(401);
    expect(res.headers()["cache-control"]).toBe("no-store");
  });

  test("un chemin qui sort du préfixe relayé n'atteint pas l'API", async ({ request }) => {
    const res = await request.get("/v1/%2e%2e/health");
    expect(res.status()).toBe(404);
    expect(await res.text()).not.toContain('"service":"api"');
  });
});
