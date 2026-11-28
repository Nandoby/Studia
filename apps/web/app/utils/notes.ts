import type { NotePoint } from "@studia/schemas";

// Fiche de révision tirée d'un cours (STU-027, ADR-0014). Création et préparation passent par le
// même chemin que le quiz : les erreurs de lancement sont lues par `quizStartErrorOf`.

/** Délai entre deux lectures d'une fiche en préparation, et nombre de lectures avant d'abandonner. */
export const NOTES_POLL_MS = 1500;
export const NOTES_POLL_MAX = 120;

/** Échecs de préparation qui ont leur propre message (`notes.failed`). `distress` est à part. */
const FAILURES = [
  "moderated",
  "document_unavailable",
  "document_too_long",
  "invalid_output",
] as const;
export type NotesFailure = (typeof FAILURES)[number] | "generic";
export const notesFailureOf = (code: string | null | undefined): NotesFailure =>
  FAILURES.find((known) => known === code) ?? "generic";

/**
 * Habillage de chaque type de point (STU-099) : une couleur d'onglet (texte `on-tab`, paire
 * testée dans CONTRAST_PAIRS) et une icône décorative. La couleur n'est jamais seule à porter le
 * sens : le libellé du type est écrit à côté.
 */
export const POINT_STYLE = {
  definition: { icon: "definition", tab: "bg-tab-blue", edge: "border-tab-blue" },
  rule: { icon: "rule", tab: "bg-tab-apricot", edge: "border-tab-apricot" },
  fact: { icon: "fact", tab: "bg-tab-mint", edge: "border-tab-mint" },
  example: { icon: "example", tab: "bg-tab-pink", edge: "border-tab-pink" },
} as const satisfies Record<NotePoint["type"], { icon: string; tab: string; edge: string }>;
