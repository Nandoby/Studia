import { describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, LOCALES } from "./index.ts";
import en from "./locales/en.json" with { type: "json" };
import fr from "./locales/fr.json" with { type: "json" };

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const catalogs = { fr: flatten(fr), en: flatten(en) };

describe("catalogues de traduction", () => {
  it("déclare le français comme langue par défaut et un catalogue par langue", () => {
    expect(DEFAULT_LOCALE).toBe("fr");
    expect(LOCALES.map((l) => l.code).sort()).toEqual(Object.keys(catalogs).sort());
  });

  it("a exactement les mêmes clés en français et en anglais", () => {
    const frKeys = [...catalogs.fr.keys()].sort();
    const enKeys = [...catalogs.en.keys()].sort();
    expect(
      enKeys.filter((k) => !catalogs.fr.has(k)),
      "clés en trop en anglais",
    ).toEqual([]);
    expect(
      frKeys.filter((k) => !catalogs.en.has(k)),
      "clés manquantes en anglais",
    ).toEqual([]);
  });

  it.each(Object.entries(catalogs))("%s : aucune valeur vide ni espace parasite", (_, messages) => {
    for (const [key, value] of messages) {
      expect(value.trim(), key).not.toBe("");
      expect(value, key).toBe(value.trim());
    }
  });

  it("garde les mêmes variables {x} dans chaque traduction", () => {
    for (const [key, value] of catalogs.fr) {
      expect(placeholders(catalogs.en.get(key) ?? ""), key).toEqual(placeholders(value));
    }
  });

  it("respecte la typographie française (apostrophe ’, espace insécable avant ? ! ; :)", () => {
    for (const [key, value] of catalogs.fr) {
      expect(value, key).not.toContain("'");
      expect(value, key).not.toMatch(/ [?!;:]/);
      expect(value, key).not.toMatch(/[^\s\u00a0\u202f][?!;:](\s|$)/);
    }
  });

  it("tutoie l'élève en français (pas de « vous »)", () => {
    for (const [key, value] of catalogs.fr) {
      expect(value, key).not.toMatch(/\b(vous|votre|vos)\b/i);
    }
  });
});
