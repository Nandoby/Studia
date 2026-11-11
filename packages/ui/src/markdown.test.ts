import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown.ts";

/** Le rendu, lu comme le ferait le navigateur. */
function dom(source: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderMarkdown(source);
  return root;
}

describe("renderMarkdown", () => {
  it("met en forme le texte courant", () => {
    const root = dom("On **isole** x.\n\n- un\n- deux");
    expect(root.querySelector("strong")?.textContent).toBe("isole");
    expect(root.querySelectorAll("li")).toHaveLength(2);
  });

  it("rend une formule entre signes dollar", () => {
    const root = dom("On obtient $3x = 15$ puis on divise.");
    expect(root.querySelector(".katex")).not.toBeNull();
    expect(root.textContent).not.toContain("$");
  });

  it("rend une formule en bloc entre doubles signes dollar", () => {
    const root = dom("$$\\frac{15}{3} = 5$$");
    expect(root.querySelector(".katex-display")).not.toBeNull();
  });

  it("garde le tracé des racines carrées (SVG de KaTeX)", () => {
    expect(dom("$BC = \\sqrt{100}$").querySelector(".katex svg path")).not.toBeNull();
  });

  it("ne garde pas un SVG actif écrit dans le texte", () => {
    const root = dom('<svg onload="alert(1)"><script>alert(1)</script></svg> $x$');
    expect(root.querySelector("script, [onload]")).toBeNull();
  });

  it("laisse un prix tel quel : un dollar seul n'ouvre pas de formule", () => {
    expect(dom("Le livre coûte 5 $ et le stylo 2 $.").querySelector(".katex")).toBeNull();
  });

  it("affiche une formule invalide sans casser le reste", () => {
    const root = dom("Avant $\\frac{1$ après");
    expect(root.textContent).toContain("Avant");
    expect(root.textContent).toContain("après");
  });

  it("n'exécute ni ne garde le HTML écrit dans le texte", () => {
    const root = dom('<img src=x onerror="alert(1)"><script>alert(1)</script> Bonjour');
    expect(root.querySelector("img, script")).toBeNull();
    expect(root.querySelector("[onerror]")).toBeNull();
    expect(root.textContent).toContain("Bonjour");
  });

  it("ne crée ni lien ni image à partir du Markdown", () => {
    const root = dom(
      "[clique](https://exemple.test) ![x](https://exemple.test/a.png) https://exemple.test",
    );
    expect(root.querySelector("a, img")).toBeNull();
  });

  it("refuse les commandes LaTeX qui créent des liens ou du HTML", () => {
    const root = dom("$\\href{javascript:alert(1)}{x}$ $\\htmlClass{a}{b}$");
    // La commande refusée reste affichée comme du texte, sans lien ni classe ajoutée.
    expect(root.querySelector("a, [href], .a")).toBeNull();
  });
});
