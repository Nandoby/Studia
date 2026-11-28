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

/** Libellé du type d'un point (`notes.point.*`) ; une définition se lit par son terme. */
export const pointLabelKey = (point: NotePoint): string | null =>
  point.type === "definition" && point.term ? null : `notes.point.${point.type}`;
