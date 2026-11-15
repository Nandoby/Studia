import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { readCourse } from "./course.ts";
import { expectNoA11yViolations, fr } from "./fixtures.ts";

// Quiz tiré d'un cours (STU-030, ADR-0013). Le worker ne tourne pas pendant ces tests : la
// création du quiz et sa préparation sont jouées en fournissant les réponses de l'API. La
// création réelle, les droits et la lecture du quiz sont couverts par les tests de l'API.

const QUIZ = {
  kind: "lesson",
  objective: "le théorème de Pythagore",
  questions: [
    {
      kind: "mcq",
      prompt: "Dans un triangle rectangle, que vaut $c^2$ ?",
      choices: [
        "$a + b$",
        "$a^2 + b^2$",
        "$2ab$",
        "<img src=x onerror=\"document.title='piraté'\">",
      ],
      answer: 1,
      explanation: "C’est l’énoncé du théorème : on additionne les **carrés** des deux côtés.",
      source: { page: 0, quote: "Dans un triangle rectangle : $a^2 + b^2 = c^2$" },
    },
    {
      kind: "true_false",
      prompt: "Le côté AB mesure 4 cm.",
      answer: false,
      explanation: "Le tableau de ton cours donne 3 cm pour AB.",
      source: { page: 0, quote: "Le côté AB du triangle mesure 3 cm." },
    },
    {
      kind: "true_false",
      prompt: "Ce cours porte sur le théorème de Pythagore.",
      answer: true,
      explanation: "C’est son titre.",
      source: { page: 1, quote: "Théorème de Pythagore" },
    },
  ],
};

/** Création acceptée, puis un quiz d'abord en préparation, prêt à la deuxième lecture. */
async function quizApi(page: Page, final: Record<string, unknown>) {
  const id = randomUUID();
  let reads = 0;
  await page.route(/\/v1\/generations$/, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 202,
          json: { generationId: id, streamUrl: `/v1/generations/${id}/stream` },
        })
      : route.fallback(),
  );
  await page.route(/\/v1\/quizzes\/[0-9a-f-]{36}$/, (route) => {
    const base = {
      id,
      document: null,
      error: null,
      quiz: null,
      createdAt: new Date().toISOString(),
    };
    return route.fulfill({
      json: reads++ === 0 ? { ...base, status: "running" } : { ...base, ...final },
    });
  });
  return id;
}

async function startQuiz(page: Page, final: Record<string, unknown>) {
  await (await readCourse(page)).click();
  await quizApi(page, final);
  await page.getByRole("button", { name: fr.quiz.start }).click();
  await expect(page.getByText(fr.quiz.preparing).first()).toBeVisible();
}

const progress = (n: number) =>
  fr.quiz.progress.replace("{n}", String(n)).replace("{total}", String(QUIZ.questions.length));

test("quiz : l'élève répond, voit la correction et le passage du cours, puis son résultat", async ({
  page,
}) => {
  await startQuiz(page, { status: "succeeded", quiz: QUIZ });

  // Question 1 (QCM) : bonne réponse. L'élève voit d'abord ce que le quiz fait travailler.
  await expect(page.getByText(progress(1))).toBeVisible();
  await expect(page.getByTestId("objectif")).toHaveText(
    fr.quiz.objective.replace("{objective}", QUIZ.objective),
  );
  const validate = page.getByRole("button", { name: fr.quiz.validate });
  await expect(validate).toBeDisabled();
  await expectNoA11yViolations(page);
  // Une proposition est une donnée non fiable : aucune balise n'en sort.
  await expect(page.locator("form img")).toHaveCount(0);
  expect(await page.title()).not.toContain("piraté");
  await page.locator("form").getByRole("radio").nth(1).check();
  await validate.click();
  const verdict = page.locator("#verdict");
  await expect(verdict).toHaveText(fr.quiz.correct);
  await expect(page.locator("#correction")).toBeFocused();
  await expect(page.getByText(fr.quiz.sourcePage.replace("{n}", "1"))).toBeVisible();
  await expect(page.locator("blockquote .katex").first()).toBeVisible();
  await expect(page.locator("form").getByRole("radio").first()).toBeDisabled();
  await expectNoA11yViolations(page);

  // Question 2 (vrai/faux) : mauvaise réponse, la bonne est donnée avec l'explication.
  await page.getByRole("button", { name: fr.quiz.next }).click();
  await expect(page.getByText(progress(2))).toBeVisible();
  // La nouvelle question prend le focus.
  await expect(page.locator("#question")).toBeFocused();
  await page.locator("form").getByRole("radio", { name: fr.quiz.true }).check();
  await page.getByRole("button", { name: fr.quiz.validate }).click();
  await expect(verdict).toHaveText(fr.quiz.incorrect);
  await expect(page.locator("#correction")).toContainText(`${fr.quiz.rightAnswer}${fr.quiz.false}`);
  await expect(page.getByText("Le tableau de ton cours donne 3 cm pour AB.")).toBeVisible();
  await expectNoA11yViolations(page);

  // Question 3 : au clavier, puis le résultat.
  await page.getByRole("button", { name: fr.quiz.next }).click();
  await expect(page.getByText(progress(3))).toBeVisible();
  await page.locator("form").getByRole("radio", { name: fr.quiz.true }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect(verdict).toHaveText(fr.quiz.correct);
  await expect(page.getByText(fr.quiz.sourcePage.replace("{n}", "2"))).toBeVisible();
  await page.getByRole("button", { name: fr.quiz.finish }).click();

  // Le titre du résultat prend le focus et porte le score pour les lecteurs d'écran.
  await expect(page.locator("#resultat")).toBeFocused();
  await expect(page.locator("#resultat")).toContainText(
    fr.quiz.result.announce.replace("{score}", "2").replace("{total}", "3"),
  );
  await expect(page.getByTestId("score")).toHaveText(
    fr.quiz.result.score.replace("{score}", "2").replace("{total}", "3"),
  );
  // Seule la question ratée est à revoir, avec sa bonne réponse et son passage.
  const review = page.getByRole("listitem").filter({ hasText: "Le côté AB mesure 4 cm." });
  await expect(review).toContainText(`${fr.quiz.result.yourAnswer}${fr.quiz.true}`);
  await expect(review).toContainText(`${fr.quiz.rightAnswer}${fr.quiz.false}`);
  await expect(
    page.getByRole("region", { name: fr.quiz.result.reviewTitle }).getByRole("listitem"),
  ).toHaveCount(1);
  await expectNoA11yViolations(page);

  // Refaire le quiz repart de la première question, sans réponse cochée.
  await page.getByRole("button", { name: fr.quiz.result.again }).click();
  await expect(page.getByText(progress(1))).toBeVisible();
  await expect(page.locator("form").getByRole("radio", { checked: true })).toHaveCount(0);
});

test("quiz : une feuille d'exercices donne de nouveaux exercices, sans passage à citer", async ({
  page,
}) => {
  const practice = {
    kind: "practice",
    objective: "l’addition des nombres relatifs",
    questions: [
      {
        kind: "mcq",
        prompt: "Calcule $(-7) + (-9)$.",
        choices: ["$2$", "$-16$", "$-2$", "$16$"],
        answer: 1,
        explanation: "On ajoute 7 et 9, et on garde le signe moins.",
        source: { page: 0, quote: "$a^2 + b^2 = c^2$" },
      },
      ...[1, 2].map((n) => ({
        kind: "true_false",
        prompt: `Affirmation ${n} : $(-1)^${n + 1} = 1$`,
        answer: n === 1,
        explanation: "Compte le nombre de facteurs négatifs.",
        source: null,
      })),
    ],
  };
  await startQuiz(page, { status: "succeeded", quiz: practice });
  await expect(page.getByTestId("objectif")).toContainText(practice.objective);

  // Exercice modèle retrouvé dans le document : montré sous son propre libellé.
  // Mauvaise réponse : la bonne est une formule, rendue comme telle et non avec ses « $ ».
  await page.locator("form").getByRole("radio").nth(0).check();
  await page.getByRole("button", { name: fr.quiz.validate }).click();
  await expect(page.locator("#verdict")).toHaveText(fr.quiz.incorrect);
  const correction = page.locator("#correction");
  await expect(correction.getByText(fr.quiz.rightAnswer)).toBeVisible();
  await expect(correction.locator(".katex").first()).toBeVisible();
  await expect(correction).not.toContainText("$");
  await expect(page.getByText(fr.quiz.model, { exact: true })).toBeVisible();
  await expect(page.getByText(fr.quiz.source, { exact: true })).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Sans modèle : la correction s'affiche, sans passage du document.
  await page.getByRole("button", { name: fr.quiz.next }).click();
  await page.locator("form").getByRole("radio", { name: fr.quiz.false }).check();
  await page.getByRole("button", { name: fr.quiz.validate }).click();
  await expect(page.locator("#verdict")).toHaveText(fr.quiz.incorrect);
  await expect(page.locator("#correction blockquote")).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test("quiz : un échec de préparation est expliqué, la détresse oriente vers de l'aide", async ({
  page,
}) => {
  await startQuiz(page, { status: "failed", error: "invalid_output" });
  await expect(page.getByText(fr.quiz.failed.invalid_output)).toBeVisible();
  await expectNoA11yViolations(page);

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await quizApi(page, { status: "failed", error: "distress" });
  await page.reload();
  await expect(page.getByRole("heading", { name: fr.solver.help.title })).toBeVisible();
  await expect(page.getByRole("link", { name: "3114" })).toBeVisible();
});

test("quiz : une coupure passagère pendant la préparation n'interrompt pas l'attente", async ({
  page,
}) => {
  await (await readCourse(page)).click();
  const id = randomUUID();
  let reads = 0;
  await page.route(/\/v1\/generations$/, (route) =>
    route.fulfill({
      status: 202,
      json: { generationId: id, streamUrl: `/v1/generations/${id}/stream` },
    }),
  );
  await page.route(/\/v1\/quizzes\/[0-9a-f-]{36}$/, (route) => {
    const base = { id, document: null, error: null, createdAt: new Date().toISOString() };
    reads++;
    if (reads === 1) return route.fulfill({ json: { ...base, status: "running", quiz: null } });
    // Deux lectures en échec de suite, puis le quiz arrive.
    if (reads <= 3) return route.fulfill({ status: 502, json: { error: "bad_gateway" } });
    return route.fulfill({ json: { ...base, status: "succeeded", quiz: QUIZ } });
  });
  await page.getByRole("button", { name: fr.quiz.start }).click();
  await expect(page.getByText(progress(1))).toBeVisible({ timeout: 15_000 });
  expect(reads).toBeGreaterThanOrEqual(4);
});

test("quiz : sans crédit, le lancement est refusé avec une explication", async ({ page }) => {
  await (await readCourse(page)).click();
  await page.route(/\/v1\/generations$/, (route) =>
    route.fulfill({ status: 402, json: { error: "insufficient_credits" } }),
  );
  await page.getByRole("button", { name: fr.quiz.start }).click();
  await expect(page.getByRole("alert")).toHaveText(fr.quiz.startErrors.insufficient_credits);
  await expectNoA11yViolations(page);
});

test("quiz : un quiz inconnu n'existe pas (API réelle)", async ({ page }) => {
  await readCourse(page);
  await page.goto(`/quiz/${randomUUID()}`);
  await expect(page.getByText(fr.quiz.notFound)).toBeVisible();
});

test.describe("quiz, thème sombre", () => {
  test.use({ colorScheme: "dark" });

  test("aucune violation WCAG 2.2 AA sur une question corrigée et sur le résultat", async ({
    page,
  }) => {
    await startQuiz(page, { status: "succeeded", quiz: QUIZ });
    for (const [index] of QUIZ.questions.entries()) {
      await page.locator("form").getByRole("radio").first().check();
      await page.getByRole("button", { name: fr.quiz.validate }).click();
      await expect(page.locator("#verdict")).toBeVisible();
      if (index === 0) await expectNoA11yViolations(page);
      const last = index === QUIZ.questions.length - 1;
      await page.getByRole("button", { name: last ? fr.quiz.finish : fr.quiz.next }).click();
    }
    await expect(page.getByTestId("score")).toBeVisible();
    await expectNoA11yViolations(page);
  });
});
