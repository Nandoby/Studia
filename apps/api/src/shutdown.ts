export interface ClosableServer {
  close(callback: (err?: Error) => void): unknown;
}

export interface ShutdownOptions {
  server: ClosableServer;
  /** Ressources fermées après le serveur HTTP (pools Postgres…), dans l'ordre. */
  resources: Array<() => Promise<void>>;
  timeoutMs?: number;
  exit?: (code: number) => void;
  log?: (line: string) => void;
}

/**
 * Arrêt propre (SIGTERM, SIGINT) : on cesse d'accepter des connexions, on laisse finir les
 * requêtes en cours, puis on ferme les pools. Au-delà du délai, sortie forcée en erreur.
 * Renvoie la fonction à brancher sur les signaux ; les appels suivants sont ignorés.
 */
export function createShutdown({
  server,
  resources,
  timeoutMs = 10_000,
  exit = (code) => process.exit(code),
  log = console.info,
}: ShutdownOptions): (signal: string) => Promise<void> {
  let started = false;

  return async (signal) => {
    if (started) return;
    started = true;
    log(`${signal} reçu : arrêt en cours…`);

    const timer = setTimeout(() => {
      log(`Arrêt non terminé après ${timeoutMs} ms : sortie forcée.`);
      exit(1);
    }, timeoutMs);
    timer.unref?.();

    try {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      for (const close of resources) await close();
      clearTimeout(timer);
      log("Arrêt terminé.");
      exit(0);
    } catch (err) {
      clearTimeout(timer);
      log(`Erreur pendant l'arrêt : ${err instanceof Error ? err.message : String(err)}`);
      exit(1);
    }
  };
}
