import { describe, expect, it } from "vitest";
import { notesFailureOf, pointLabelKey } from "./notes.ts";

const point = (values: Record<string, unknown>) =>
  ({
    type: "fact",
    term: null,
    text: "x",
    source: { page: 0, quote: "une phrase du cours" },
    ...values,
  }) as Parameters<typeof pointLabelKey>[0];

describe("fiche de révision (STU-027)", () => {
  it("donne un message connu, ou générique, aux échecs de préparation", () => {
    expect(notesFailureOf("invalid_output")).toBe("invalid_output");
    expect(notesFailureOf("distress")).toBe("generic");
    expect(notesFailureOf(null)).toBe("generic");
  });

  it("nomme le type d'un point, sauf une définition qui se lit par son terme", () => {
    expect(pointLabelKey(point({ type: "rule" }))).toBe("notes.point.rule");
    expect(pointLabelKey(point({ type: "definition", term: "Hypoténuse" }))).toBeNull();
    expect(pointLabelKey(point({ type: "definition" }))).toBe("notes.point.definition");
  });
});
