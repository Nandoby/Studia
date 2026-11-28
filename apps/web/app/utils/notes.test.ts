import { describe, expect, it } from "vitest";
import { notesFailureOf, POINT_STYLE } from "./notes.ts";

describe("fiche de révision (STU-027)", () => {
  it("donne un message connu, ou générique, aux échecs de préparation", () => {
    expect(notesFailureOf("invalid_output")).toBe("invalid_output");
    expect(notesFailureOf("distress")).toBe("generic");
    expect(notesFailureOf(null)).toBe("generic");
  });

  it("habille chaque type de point d'une couleur d'onglet et d'une icône distinctes", () => {
    const styles = Object.values(POINT_STYLE);
    expect(new Set(styles.map((s) => s.tab)).size).toBe(styles.length);
    expect(new Set(styles.map((s) => s.icon)).size).toBe(styles.length);
    for (const style of styles) expect(style.tab).toMatch(/^bg-tab-/);
  });
});
