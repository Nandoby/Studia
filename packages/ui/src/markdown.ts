import DOMPurify from "dompurify";
import katex from "katex";
import createMarkdownIt, { type MarkdownIt } from "markdown-it";

/**
 * Rendu du texte écrit par le modèle (étapes du solveur) : Markdown + formules LaTeX.
 *
 * Ce texte est une donnée non fiable (un énoncé peut chercher à faire écrire du HTML au
 * modèle). Trois barrières : le HTML du Markdown est échappé, les liens et les images sont
 * désactivés, et le résultat passe par DOMPurify avant d'être rendu.
 */

function renderMath(tex: string, displayMode: boolean): string {
  return katex.renderToString(tex, {
    displayMode,
    throwOnError: false,
    // Ni \href, ni \includegraphics, ni \htmlClass… : rien qui sorte de la formule.
    trust: false,
    strict: "ignore",
    // Formule invalide : affichée dans la couleur du texte, pas dans un rouge hors palette.
    errorColor: "currentColor",
    maxExpand: 500,
    maxSize: 20,
  });
}

const DOLLAR = 0x24;
const BACKSLASH = 0x5c;

/**
 * Formules entre `$…$` (dans la ligne) et `$$…$$` (en bloc). Un dollar suivi ou précédé d'une
 * espace n'ouvre ni ne ferme une formule : « 5 $ et 2 $ » reste un prix.
 */
function mathPlugin(md: MarkdownIt): void {
  md.inline.ruler.before("escape", "math", (state, silent) => {
    const { src, pos } = state;
    if (src.charCodeAt(pos) !== DOLLAR) return false;
    const display = src.charCodeAt(pos + 1) === DOLLAR;
    const open = display ? 2 : 1;
    const start = pos + open;
    if (start >= src.length || /\s/.test(src.charAt(start))) return false;

    let end = start;
    for (; end < src.length; end++) {
      const code = src.charCodeAt(end);
      if (code === BACKSLASH) end++;
      else if (code === DOLLAR && (!display || src.charCodeAt(end + 1) === DOLLAR)) break;
    }
    if (end >= src.length || end === start || /\s/.test(src.charAt(end - 1))) return false;

    if (!silent) {
      const token = state.push(display ? "math_block" : "math_inline", "", 0);
      token.content = src.slice(start, end);
    }
    state.pos = end + open;
    return true;
  });
  md.renderer.rules.math_inline = (tokens, i) => renderMath(tokens[i]?.content ?? "", false);
  md.renderer.rules.math_block = (tokens, i) => renderMath(tokens[i]?.content ?? "", true);
}

const md = createMarkdownIt({ html: false, linkify: false, breaks: true })
  .disable(["link", "image", "autolink"])
  .use(mathPlugin);

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** HTML sûr à passer à `v-html`. Hors navigateur (rendu serveur), le texte brut échappé. */
export function renderMarkdown(source: string): string {
  // Sans DOM, DOMPurify rend son entrée telle quelle : on ne s'y fie pas.
  if (!DOMPurify.isSupported) return `<p>${escapeHtml(source)}</p>`;
  return DOMPurify.sanitize(md.render(source), {
    // SVG : KaTeX dessine ainsi les racines, les accolades et les grandes parenthèses.
    USE_PROFILES: { html: true, mathMl: true, svg: true },
    // MathML de KaTeX (lu par les lecteurs d'écran) : la source LaTeX y est jointe en annotation.
    ADD_TAGS: ["semantics", "annotation"],
    ADD_ATTR: ["encoding"],
    FORBID_TAGS: [
      ...["a", "img", "style", "script", "form", "input", "button", "iframe"],
      ...["foreignObject", "use", "animate", "set", "annotation-xml"],
    ],
  });
}
