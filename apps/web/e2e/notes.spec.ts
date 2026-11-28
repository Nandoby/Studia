import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { PNG, readCourse } from "./course.ts";
import { expectNoA11yViolations, fr } from "./fixtures.ts";

// Fiche de révision tirée d'un cours (STU-027, ADR-0014). Le worker ne tourne pas pendant ces
// tests : la création de la fiche et sa préparation sont jouées en fournissant les réponses de
// l'API. La création réelle, les droits et la lecture sont couverts par les tests de l'API.

const XSS = "<img src=x onerror=\"document.title='piraté'\">";
const quote = (text: string, page = 0) => ({ page, quote: text });

const LESSON = {
  kind: "lesson",
  title: "Le théorème de Pythagore",
  objective: "le théorème de Pythagore et sa réciproque",
  sections: [
    {
      title: "Le théorème",
      points: [
        {
          type: "definition",
          term: "Hypoténuse",
          text: "Le côté opposé à l’angle droit.",
          source: quote("L’hypoténuse est le côté opposé à l’angle droit."),
        },
        {
          type: "rule",
          term: null,
          text: "Dans un triangle rectangle, $a^2 + b^2 = c^2$.",
          source: quote("Dans un triangle rectangle : $a^2 + b^2 = c^2$"),
        },
      ],
    },
    {
      title: "La réciproque",
      points: [
        {
          type: "fact",
          term: null,
          text: `Si l’égalité est vraie, le triangle est rectangle. ${XSS}`,
          source: quote("Si $a^2 + b^2 = c^2$, alors le triangle est rectangle.", 1),
        },
      ],
    },
  ],
  essentials: [
    {
      type: "rule",
      term: null,
      text: "$a^2 + b^2 = c^2$ dans un triangle rectangle.",
      source: quote("Dans un triangle rectangle : $a^2 + b^2 = c^2$"),
    },
  ],
};

const PRACTICE = {
  kind: "practice",
  title: "Calculer avec des nombres relatifs",
  objective: "l’addition des nombres relatifs",
  steps: [
    { text: "Regarde les signes des deux nombres." },
    { text: "Même signe : additionne les distances à zéro et garde le signe." },
  ],
  example: {
    statement: "Calcule $(-6) + (-9)$.",
    steps: ["Les deux nombres sont négatifs.", "$6 + 9 = 15$, donc le résultat est négatif."],
    answer: "$-15$",
  },
  pitfalls: ["Oublier le signe du résultat."],
};

/** Création acceptée, puis une fiche d'abord en préparation, prête à la deuxième lecture. */
async function notesApi(page: Page, final: Record<string, unknown>) {
  const id = randomUUID();
  let reads = 0;
  let created: unknown = null;
  await page.route(/\/v1\/generations$/, (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    created = route.request().postDataJSON();
    return route.fulfill({
      status: 202,
      json: { generationId: id, streamUrl: `/v1/generations/${id}/stream` },
    });
  });
  await page.route(/\/v1\/notes\/[0-9a-f-]{36}$/, (route) => {
    const base = {
      id,
      document: null,
      error: null,
      notes: null,
      createdAt: new Date().toISOString(),
    };
    return route.fulfill({
      json: reads++ === 0 ? { ...base, status: "running" } : { ...base, ...final },
    });
  });
  return { id, created: () => created };
}

async function startNotes(page: Page, final: Record<string, unknown>) {
  await (await readCourse(page)).click();
  const api = await notesApi(page, final);
  await page.getByRole("button", { name: fr.notes.start }).click();
  await expect(page.getByText(fr.notes.preparing).first()).toBeVisible();
  return api;
}

test("fiche : une leçon donne l'essentiel, les parties et le passage du cours de chaque point", async ({
  page,
}) => {
  const api = await startNotes(page, { status: "succeeded", notes: LESSON });

  await expect(page.locator("#fiche")).toHaveText(LESSON.title);
  await expect(page.locator("#fiche")).toBeFocused();
  expect(api.created()).toMatchObject({ type: "notes", locale: "fr" });
  expect(page.url()).toContain(`/fiche/${api.id}`);
  await expect(page.getByTestId("objectif")).toHaveText(
    fr.notes.objective.replace("{objective}", LESSON.objective),
  );
  await expect(page.getByText(fr.notes.kindLesson)).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: fr.notes.essentials })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "La réciproque" })).toBeVisible();
  // Une définition se lit par son terme, les autres points par leur type.
  await expect(page.getByText("Hypoténuse", { exact: true })).toBeVisible();
  await expect(page.getByText(fr.notes.point.rule).first()).toBeVisible();
  await expect(page.locator("article .katex").first()).toBeVisible();

  // Le passage du cours est montré à la demande ; le cours a plusieurs pages, la page est donnée.
  const sources = page.locator("details");
  await expect(sources).toHaveCount(3);
  const third = sources.nth(2);
  await expect(third.locator("summary")).toHaveText(fr.notes.sourcePage.replace("{n}", "2"));
  await third.locator("summary").click();
  await expect(third.locator("blockquote")).toContainText("alors le triangle est rectangle");

  // Le texte de la fiche est une donnée non fiable : aucune balise n'en sort.
  await expect(page.locator("article img")).toHaveCount(0);
  expect(await page.title()).not.toContain("piraté");
  await expectNoA11yViolations(page);

  await page.getByRole("link", { name: fr.notes.backToDocuments }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: fr.documents.title })).toBeVisible();
});

test("fiche : un point montre l'illustration du cours qu'il cite (STU-101)", async ({ page }) => {
  const illustrated = structuredClone(LESSON);
  const [first] = illustrated.sections;
  if (first?.points[1]) Object.assign(first.points[1], { figure: 2 });
  const course = { id: randomUUID(), title: "pythagore" };
  await page.route(/\/v1\/documents\/[0-9a-f-]{36}\/figures$/, (route) =>
    route.fulfill({
      json: {
        figures: [
          {
            index: 2,
            page: 0,
            label: "Triangle rectangle",
            decorative: false,
            width: 40,
            height: 30,
          },
        ],
      },
    }),
  );
  await page.route(/\/v1\/documents\/[0-9a-f-]{36}\/figures\/\d+$/, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG }),
  );
  await startNotes(page, { status: "succeeded", notes: illustrated, document: course });

  const figures = page.getByTestId("figure");
  await expect(figures).toHaveCount(1);
  await expect(figures).toHaveAttribute("alt", "Triangle rectangle");
  await expect(figures).toHaveAttribute("src", `/v1/documents/${course.id}/figures/2`);
  // Le point illustré est bien celui qui cite l'illustration.
  await expect(
    page.getByRole("listitem").filter({ has: figures }).getByText(fr.notes.point.rule),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("fiche : des exercices donnent la méthode et un exemple, corrigé à la demande", async ({
  page,
}) => {
  await startNotes(page, { status: "succeeded", notes: PRACTICE });

  await expect(page.getByText(fr.notes.kindPractice)).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: fr.notes.method })).toBeVisible();
  await expect(page.locator("ol").first().getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("heading", { level: 2, name: fr.notes.pitfalls })).toBeVisible();

  // L'élève essaie d'abord : la correction n'est pas encore là.
  await expect(page.getByText(fr.notes.tryFirst)).toBeVisible();
  await expect(page.getByText(fr.notes.answer)).toHaveCount(0);
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: fr.notes.showSolution }).click();
  const correction = page.locator("#correction");
  await expect(correction).toBeFocused();
  await expect(correction).toContainText(fr.notes.answer);
  await expect(correction.locator(".katex").first()).toBeVisible();
  await expectNoA11yViolations(page);
});

test("fiche : un échec de préparation est expliqué, la détresse oriente vers de l'aide", async ({
  page,
}) => {
  await startNotes(page, { status: "failed", error: "invalid_output" });
  await expect(page.getByRole("alert")).toHaveText(fr.notes.failed.invalid_output);
  await expectNoA11yViolations(page);

  await notesApi(page, { status: "failed", error: "distress" });
  await page.reload();
  await expect(page.getByRole("heading", { name: fr.solver.help.title })).toBeVisible();
});

test("fiche : sans crédit, le lancement est refusé avec une explication", async ({ page }) => {
  await (await readCourse(page)).click();
  await page.route(/\/v1\/generations$/, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 402, json: { error: "insufficient_credits" } })
      : route.fallback(),
  );
  await page.getByRole("button", { name: fr.notes.start }).click();
  await expect(page.getByRole("alert")).toHaveText(fr.notes.startErrors.insufficient_credits);
});

test("fiche : une fiche inconnue n'existe pas (API réelle)", async ({ page }) => {
  await (await readCourse(page)).click();
  await page.goto(`/fiche/${randomUUID()}`);
  await expect(page.getByText(fr.notes.notFound)).toBeVisible();
});

test.describe("thème sombre", () => {
  test.use({ colorScheme: "dark" });

  test("aucune violation WCAG 2.2 AA sur une fiche de cours", async ({ page }) => {
    await startNotes(page, { status: "succeeded", notes: LESSON });
    await expect(page.locator("#fiche")).toBeVisible();
    await page.locator("details summary").first().click();
    await expectNoA11yViolations(page);
  });
});
