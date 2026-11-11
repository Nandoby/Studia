// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, relativeLuminance } from "./contrast.ts";
import {
  COLOR_TOKENS,
  COLORS,
  CONTRAST_PAIRS,
  MIN_TEXT_CONTRAST,
  THEMES,
  type ThemeName,
} from "./tokens.ts";

const css = readFileSync(new URL("../assets/css/main.css", import.meta.url), "utf8");

function block(selector: RegExp): string {
  const match = selector.exec(css);
  if (!match?.[1]) throw new Error(`Bloc introuvable : ${selector}`);
  return match[1];
}

const BLOCKS: Array<{ theme: ThemeName; name: string; body: string }> = [
  { theme: "light", name: ":root", body: block(/^:root\s*\{([^}]*)\}/m) },
  {
    theme: "dark",
    name: "prefers-color-scheme: dark",
    body: block(/:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/),
  },
  {
    theme: "dark",
    name: '[data-theme="dark"]',
    body: block(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/),
  },
];

describe("contraste WCAG", () => {
  it("calcule les valeurs de référence (noir/blanc 21:1)", () => {
    expect(relativeLuminance("#FFFFFF")).toBeCloseTo(1);
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21);
    expect(contrastRatio("#777777", "#FFFFFF")).toBeCloseTo(4.48, 2);
  });

  it("refuse une couleur mal formée", () => {
    expect(() => relativeLuminance("orange")).toThrow(/invalide/);
  });

  for (const theme of THEMES) {
    it.each(CONTRAST_PAIRS)(`${theme} : $fg sur $bg ≥ $min ($usage)`, ({ fg, bg, min }) => {
      expect(contrastRatio(COLORS[theme][fg], COLORS[theme][bg])).toBeGreaterThanOrEqual(min);
    });
  }

  it("interdit le texte clair sur le jaune (piège de la palette)", () => {
    expect(contrastRatio("#FFFFFF", COLORS.light.accent)).toBeLessThan(4.5);
    // Tout texte posé sur le jaune est en on-accent (les formes et anneaux peuvent être autres).
    const textOnAccent = CONTRAST_PAIRS.filter(
      (p) => p.bg === "accent" && p.min >= MIN_TEXT_CONTRAST,
    );
    expect(textOnAccent.every((p) => p.fg === "on-accent")).toBe(true);
  });
});

describe("main.css reprend exactement les tokens", () => {
  it.each(BLOCKS)("bloc $name", ({ theme, body }) => {
    for (const token of COLOR_TOKENS) {
      const decl = new RegExp(`--${token}:\\s*(#[0-9A-Fa-f]{6});`).exec(body);
      expect(decl?.[1]?.toUpperCase(), `--${token}`).toBe(COLORS[theme][token].toUpperCase());
    }
  });

  it("expose chaque token comme couleur Tailwind", () => {
    for (const token of COLOR_TOKENS) {
      expect(css).toContain(`--color-${token}: var(--${token});`);
    }
  });

  it("n'importe aucune police depuis un CDN tiers", () => {
    expect(css).not.toMatch(/fonts\.googleapis|fonts\.gstatic|https?:\/\//);
  });
});
