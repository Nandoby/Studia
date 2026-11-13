import type { SseEvent } from "@studia/schemas";

/**
 * Fil d'un exercice guidé par le tuteur côté site (STU-024, ADR-0009) : les messages de l'élève
 * et ceux de Studia, dans l'ordre. Un message de l'élève resté sans réponse (échec) est retiré
 * du fil et rendu à la saisie, pour qu'il puisse le renvoyer.
 */
export interface TutorMessage {
  from: "student" | "tutor";
  text: string;
}

export interface TutorState {
  /** waiting : Studia écrit ; ready : à l'élève ; solved : exercice terminé ; failed : réponse non arrivée. */
  phase: "waiting" | "ready" | "solved" | "failed";
  messages: TutorMessage[];
  /** Message de l'élève dont la réponse a échoué, à remettre dans la saisie. */
  unsent: string | null;
  /** Code du dernier échec (`moderated`, `distress`, `interrupted`…), traduit par l'écran. */
  error: string | null;
}

/** Exercice lancé : on attend la première question de Studia. */
export const startedTutor = (): TutorState => ({
  phase: "waiting",
  messages: [],
  unsent: null,
  error: null,
});

export function sendTutorMessage(state: TutorState, text: string): TutorState {
  if (state.phase !== "ready" && state.phase !== "failed") return state;
  return {
    phase: "waiting",
    messages: [...state.messages, { from: "student", text }],
    unsent: null,
    error: null,
  };
}

/**
 * La réponse attendue n'arrivera pas : le dernier message de l'élève quitte le fil. Il retourne
 * à la saisie pour être renvoyé, sauf s'il a été écarté par la modération (ADR-0010).
 */
export function failTutorTurn(state: TutorState, code = "interrupted"): TutorState {
  if (state.phase !== "waiting") return state;
  const last = state.messages.at(-1);
  if (last?.from !== "student") {
    return { phase: "failed", messages: state.messages, unsent: null, error: code };
  }
  const refused = code === "moderated" || code === "distress";
  return {
    phase: "failed",
    messages: state.messages.slice(0, -1),
    unsent: refused ? null : last.text,
    error: code,
  };
}

/** Intègre un événement du flux de la génération en cours. */
export function applyTutorEvent(state: TutorState, event: SseEvent): TutorState {
  if (state.phase !== "waiting") return state;
  if (event.type === "error") return failTutorTurn(state, event.code);
  if (event.type !== "step" || (event.kind !== "reply" && event.kind !== "solved")) return state;
  return {
    phase: event.kind === "solved" ? "solved" : "ready",
    messages: [...state.messages, { from: "tutor", text: event.markdown }],
    unsent: null,
    error: null,
  };
}
