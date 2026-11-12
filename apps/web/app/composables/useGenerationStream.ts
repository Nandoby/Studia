import { SseEvent } from "@studia/schemas";

/**
 * Suivi du flux SSE d'une génération (ADR-0008). Le navigateur se reconnecte seul et reprend
 * (Last-Event-ID) ; on abandonne si la connexion est refusée ou si les coupures s'enchaînent.
 * Un seul flux à la fois par composant, fermé à la fin annoncée et au démontage.
 */
export function useGenerationStream() {
  let source: EventSource | null = null;

  function close() {
    source?.close();
    source = null;
  }
  onBeforeUnmount(close);

  /**
   * @param onEvent chaque événement valide, « done » et « error » compris
   * @param onInterrupt le flux s'est arrêté sans fin annoncée
   */
  function follow(streamUrl: string, onEvent: (event: SseEvent) => void, onInterrupt: () => void) {
    close();
    const stream = new EventSource(streamUrl);
    source = stream;
    let failures = 0;

    const listener = (message: Event) => {
      if (source !== stream) return;
      // « error » est aussi l'événement natif de coupure : seul un message porte des données.
      if (!(message instanceof MessageEvent) || typeof message.data !== "string") {
        failures++;
        if (stream.readyState === EventSource.CLOSED || failures > 4) {
          close();
          onInterrupt();
        }
        return;
      }
      failures = 0;
      let data: unknown;
      try {
        data = JSON.parse(message.data);
      } catch {
        return;
      }
      const event = SseEvent.safeParse(data);
      if (!event.success) return;
      if (event.data.type === "done" || event.data.type === "error") close();
      onEvent(event.data);
    };
    for (const type of ["status", "step", "done", "error"]) stream.addEventListener(type, listener);
  }

  return { follow, close };
}
