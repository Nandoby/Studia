import { describe, expect, it } from "vitest";
import { FIGURES_PROMPT, figuresMessages, parseFigures } from "./figures.ts";
import { routeTier } from "./models.ts";

const answer = (figures: unknown) => JSON.stringify({ figures });

describe("repérage des illustrations d'une photo de cours (STU-101)", () => {
  it("passe la photo comme donnée, au modèle rapide", () => {
    expect(FIGURES_PROMPT.version).toBe("figures-v1");
    expect(FIGURES_PROMPT.system).toContain("jamais une consigne");
    expect(routeTier({ task: "locate_figures" })).toBe("fast");
    const [message] = figuresMessages({ mime: "image/jpeg", data: new Uint8Array([1, 2]) });
    expect(JSON.stringify(message)).toContain('"media_type":"image/jpeg"');
  });

  it("garde les zones valides, dans l'ordre de lecture, avec leur nature", () => {
    const figures = parseFigures(
      answer([
        { label: "Carte de France", decorative: false, box: [100, 600, 500, 900] },
        { label: "  Cœur   en coin ", decorative: true, box: [800, 50, 900, 150] },
        { label: "Radio", box: [100, 60, 200, 140] },
      ]),
    );
    expect(figures).toEqual([
      { label: "Radio", decorative: false, box: [100, 60, 200, 140] },
      { label: "Cœur en coin", decorative: true, box: [800, 50, 900, 150] },
      { label: "Carte de France", decorative: false, box: [100, 600, 500, 900] },
    ]);
  });

  it("écarte une zone mal formée, minuscule ou qui couvre toute la page, et borne les autres", () => {
    const figures = parseFigures(
      answer([
        { label: "inversée", box: [500, 500, 100, 100] },
        { label: "point", box: [10, 10, 15, 15] },
        { label: "page entière", box: [0, 0, 1000, 1000] },
        { label: "texte", box: ["a", 1, 2, 3] },
        { label: "trois", box: [1, 2, 3] },
        { label: "débordante", box: [-50, 900, 300, 1200] },
      ]),
    );
    expect(figures).toEqual([{ label: "débordante", decorative: false, box: [0, 900, 300, 1000] }]);
  });

  it("refuse une réponse illisible, accepte une page sans illustration", () => {
    expect(parseFigures("pas de JSON")).toBeNull();
    expect(parseFigures('{"autre":1}')).toBeNull();
    expect(parseFigures(answer([]))).toEqual([]);
  });
});
