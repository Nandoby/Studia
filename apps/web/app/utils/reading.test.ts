import type { DocumentSummary } from "@studia/schemas";
import { describe, expect, it } from "vitest";
import { demoteHeadings, isReading, mergeReadings } from "./reading.ts";

const doc = (id: string, values: Partial<DocumentSummary> = {}): DocumentSummary => ({
  id,
  kind: "image",
  title: `Cours ${id}`,
  mime: "image/jpeg",
  bytes: 1000,
  received: true,
  reading: "pending",
  readingError: null,
  createdAt: "2026-11-15T10:00:00.000Z",
  ...values,
});

describe("lecture des documents à l'écran (STU-018)", () => {
  it("attend seulement les documents reçus dont la lecture est en cours", () => {
    expect(isReading(doc("a"))).toBe(true);
    expect(isReading(doc("a", { received: false }))).toBe(false);
    for (const reading of ["ready", "failed", "unsupported"] as const) {
      expect(isReading(doc("a", { reading }))).toBe(false);
    }
  });

  it("met à jour l'état sans changer l'ordre, et signale les lectures finies", () => {
    const current = [doc("a"), doc("b"), doc("c", { reading: "ready" })];
    const fetched = [
      doc("c", { reading: "ready" }),
      doc("b", { reading: "failed", readingError: "unreadable" }),
      doc("a", { reading: "ready" }),
    ];

    const { documents, finished } = mergeReadings(current, fetched);

    expect(documents.map((d) => [d.id, d.reading])).toEqual([
      ["a", "ready"],
      ["b", "failed"],
      ["c", "ready"],
    ]);
    expect(finished.map((d) => d.id)).toEqual(["a", "b"]);
  });

  it("garde un document que l'API ne renvoie pas encore, et n'en ajoute aucun", () => {
    const { documents, finished } = mergeReadings([doc("a")], [doc("z", { reading: "ready" })]);
    expect(documents.map((d) => d.id)).toEqual(["a"]);
    expect(finished).toEqual([]);
  });
});

describe("titres du cours recopié", () => {
  it("descend les titres d'un niveau, sans dépasser le sixième", () => {
    expect(demoteHeadings("# Titre\n\ntexte\n## Partie\n###### Fin")).toBe(
      "## Titre\n\ntexte\n### Partie\n###### Fin",
    );
  });

  it("laisse les blocs de code et les dièses dans une phrase", () => {
    const code = "```python\n# commentaire\nx = 1\n```";
    expect(demoteHeadings(`${code}\n# Après`)).toBe(`${code}\n## Après`);
    expect(demoteHeadings("le n°#3 et #hashtag")).toBe("le n°#3 et #hashtag");
  });
});
