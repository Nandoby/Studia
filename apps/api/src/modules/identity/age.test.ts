import { describe, expect, it } from "vitest";
import { ageBandFor, conservativeAge, currentAgeBand } from "./age.ts";

const on = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe("conservativeAge", () => {
  it("compte l'anniversaire comme passé le mois suivant", () => {
    expect(conservativeAge({ year: 2011, month: 3 }, on("2026-04-01"))).toBe(15);
  });

  it("compte l'anniversaire comme non passé pendant le mois de naissance (jour inconnu)", () => {
    expect(conservativeAge({ year: 2011, month: 4 }, on("2026-04-30"))).toBe(14);
  });

  it("compte l'anniversaire comme non passé avant le mois de naissance", () => {
    expect(conservativeAge({ year: 2011, month: 12 }, on("2026-11-08"))).toBe(14);
  });
});

describe("ageBandFor", () => {
  it.each([
    [{ year: 2012, month: 1 }, "2026-11-08", "u15"],
    [{ year: 2011, month: 11 }, "2026-11-08", "u15"], // 15 ans ce mois-ci : prudence
    [{ year: 2011, month: 10 }, "2026-11-08", "15_17"],
    [{ year: 2008, month: 11 }, "2026-11-08", "15_17"],
    [{ year: 2008, month: 10 }, "2026-11-08", "adult"],
    [{ year: 1980, month: 6 }, "2026-11-08", "adult"],
  ] as const)("%o au %s → %s", (birth, at, band) => {
    expect(ageBandFor(birth, on(at))).toBe(band);
  });

  it("refuse une naissance dans le futur", () => {
    expect(() => ageBandFor({ year: 2026, month: 12 }, on("2026-11-08"))).toThrow(RangeError);
    expect(() => ageBandFor({ year: 2027, month: 1 }, on("2026-11-08"))).toThrow(RangeError);
  });

  it("utilise le mois UTC (aucune dépendance au fuseau du serveur)", () => {
    // 31 mars 23 h à Paris = 31 mars 21 h UTC → mois de mars.
    expect(ageBandFor({ year: 2011, month: 3 }, new Date("2026-03-31T21:00:00Z"))).toBe("u15");
    expect(ageBandFor({ year: 2011, month: 3 }, new Date("2026-04-01T00:30:00Z"))).toBe("15_17");
  });
});

describe("currentAgeBand (STU-062)", () => {
  const at = new Date("2029-06-15T12:00:00Z");

  it("suit l'âge du jour, pas la tranche déclarée", () => {
    // Déclaré « u15 » en 2026 (né en mars 2014) : 15 ans révolus en juin 2029.
    expect(currentAgeBand({ ageBand: "u15", birthYear: 2014, birthMonth: 3 }, at)).toBe("15_17");
    // Né en juin 2014 : l'anniversaire ne compte qu'à partir du mois suivant.
    expect(currentAgeBand({ ageBand: "u15", birthYear: 2014, birthMonth: 6 }, at)).toBe("u15");
  });

  it("reste nul tant que l'âge n'est pas déclaré", () => {
    expect(currentAgeBand({ ageBand: null, birthYear: null, birthMonth: null }, at)).toBeNull();
  });

  it("garde la tranche enregistrée d'un compte sans date de naissance", () => {
    expect(currentAgeBand({ ageBand: "adult", birthYear: null, birthMonth: null }, at)).toBe(
      "adult",
    );
  });
});
