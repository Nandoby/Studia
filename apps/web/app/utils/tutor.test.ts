import type { SseEvent } from "@studia/schemas";
import { describe, expect, it } from "vitest";
import { applyTutorEvent, failTutorTurn, sendTutorMessage, startedTutor } from "./tutor.ts";

const tutor = (markdown: string, kind: "reply" | "solved" | "step" = "reply"): SseEvent => ({
  type: "step",
  index: 0,
  markdown,
  work: "",
  kind,
});
const failure: SseEvent = { type: "error", code: "invalid_output", message: "" };

describe("fil du tuteur", () => {
  it("attend la première question, puis donne la main à l'élève", () => {
    const state = applyTutorEvent(startedTutor(), tutor("Par quoi commences-tu ?"));
    expect(state).toEqual({
      phase: "ready",
      messages: [{ from: "tutor", text: "Par quoi commences-tu ?" }],
      unsent: null,
      error: null,
    });
  });

  it("enchaîne message de l'élève et réponse de Studia", () => {
    let state = applyTutorEvent(startedTutor(), tutor("Par quoi commences-tu ?"));
    state = sendTutorMessage(state, "J'enlève 5");
    expect(state.phase).toBe("waiting");
    state = applyTutorEvent(state, tutor("Oui. Et ensuite ?"));
    expect(state.messages.map((m) => m.from)).toEqual(["tutor", "student", "tutor"]);
    expect(state.phase).toBe("ready");
  });

  it("termine l'exercice quand Studia l'annonce résolu", () => {
    let state = applyTutorEvent(startedTutor(), tutor("?"));
    state = applyTutorEvent(sendTutorMessage(state, "x = 5"), tutor("Bravo !", "solved"));
    expect(state.phase).toBe("solved");
    expect(sendTutorMessage(state, "encore")).toBe(state);
  });

  it("rend son message à l'élève quand la réponse échoue, et le laisse le renvoyer", () => {
    let state = applyTutorEvent(startedTutor(), tutor("?"));
    state = applyTutorEvent(sendTutorMessage(state, "x = 4"), failure);
    expect(state).toEqual({
      phase: "failed",
      messages: [{ from: "tutor", text: "?" }],
      unsent: "x = 4",
      error: "invalid_output",
    });
    expect(sendTutorMessage(state, "x = 4").phase).toBe("waiting");
  });

  it("signale l'échec de la première question, sans message à rendre", () => {
    expect(applyTutorEvent(startedTutor(), failure)).toEqual({
      phase: "failed",
      messages: [],
      unsent: null,
      error: "invalid_output",
    });
    expect(failTutorTurn(startedTutor()).phase).toBe("failed");
  });

  it("ne rend pas à l'élève un message écarté par la modération", () => {
    for (const code of ["moderated", "distress"]) {
      let state = applyTutorEvent(startedTutor(), tutor("?"));
      state = applyTutorEvent(sendTutorMessage(state, "texte refusé"), {
        type: "error",
        code,
        message: "",
      });
      expect(state).toMatchObject({ phase: "failed", unsent: null, error: code });
      expect(state.messages).toHaveLength(1);
    }
  });

  it("ignore les événements hors attente et ceux du solveur", () => {
    const ready = applyTutorEvent(startedTutor(), tutor("?"));
    expect(applyTutorEvent(ready, tutor("doublon"))).toBe(ready);
    expect(applyTutorEvent(ready, failure)).toBe(ready);
    const waiting = startedTutor();
    expect(applyTutorEvent(waiting, tutor("étape", "step"))).toBe(waiting);
    expect(applyTutorEvent(waiting, { type: "done" })).toBe(waiting);
  });

  it("n'envoie rien pendant que Studia écrit", () => {
    const waiting = startedTutor();
    expect(sendTutorMessage(waiting, "x")).toBe(waiting);
  });
});
