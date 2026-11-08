import type { ApiConfig } from "../../config.ts";

export interface MagicLinkMessage {
  to: string;
  url: string;
}

/** Envoi des emails transactionnels du module identity. */
export interface Mailer {
  sendMagicLink(message: MagicLinkMessage): Promise<void>;
}

/** Développement uniquement : affiche le lien dans la console au lieu de l'envoyer. */
export function createConsoleMailer(log: (line: string) => void = console.info): Mailer {
  return {
    async sendMagicLink({ to, url }) {
      log(`[dev] Lien de connexion pour ${to} : ${url}`);
    },
  };
}

/**
 * Aucun fournisseur d'email UE n'est encore choisi (ADR-0004) : en production, l'API refuse
 * de démarrer plutôt que d'écrire des liens de connexion dans les journaux.
 */
export function createMailer(config: Pick<ApiConfig, "env">): Mailer {
  if (config.env === "production") {
    throw new Error(
      "Aucun fournisseur d'email configuré : le lien magique est indisponible en production.",
    );
  }
  return createConsoleMailer();
}
