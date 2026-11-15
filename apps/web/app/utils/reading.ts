import type { DocumentSummary } from "@studia/schemas";

// Lecture des documents par l'application (STU-018) : l'écran redemande la liste tant qu'une
// lecture est en cours, et annonce celles qui viennent de finir.

/** Délai entre deux relectures de la liste, et nombre de relectures avant d'arrêter d'attendre. */
export const READING_POLL_MS = 3000;
export const READING_POLL_MAX = 100;

/** Le document est-il en cours de lecture ? */
export const isReading = (doc: DocumentSummary) => doc.received && doc.reading === "pending";

/**
 * Met à jour la liste affichée avec l'état venu de l'API, sans changer l'ordre ni retirer ce que
 * l'API ne renvoie pas (document reçu à l'instant). `finished` : les lectures qui viennent de
 * se terminer, à annoncer.
 */
export function mergeReadings(
  current: readonly DocumentSummary[],
  fetched: readonly DocumentSummary[],
): { documents: DocumentSummary[]; finished: DocumentSummary[] } {
  const fresh = new Map(fetched.map((doc) => [doc.id, doc]));
  const finished: DocumentSummary[] = [];
  const documents = current.map((doc) => {
    const next = fresh.get(doc.id);
    if (!next) return doc;
    if (isReading(doc) && !isReading(next)) finished.push(next);
    return next;
  });
  return { documents, finished };
}

/**
 * Descend d'un niveau les titres du cours recopié : le titre de la page reste le seul de premier
 * niveau. Les lignes d'un bloc de code (commentaires Python, par exemple) ne sont pas touchées.
 */
export function demoteHeadings(markdown: string): string {
  let fenced = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s{0,3}(```|~~~)/.test(line)) fenced = !fenced;
      return fenced ? line : line.replace(/^(\s{0,3})(#{1,5})(?=\s)/, "$1$2#");
    })
    .join("\n");
}
