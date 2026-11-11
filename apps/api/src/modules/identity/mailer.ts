import { appendFile } from "node:fs/promises";
import type { ApiConfig } from "../../config.ts";

export interface MagicLinkMessage {
  to: string;
  url: string;
}

export interface GuardianConsentMessage {
  to: string;
  /** Page du front ; le jeton est dans le fragment (jamais envoyé ni journalisé par un serveur). */
  url: string;
  /** Email de l'élève, pour que le tuteur sache qui demande. */
  studentEmail: string;
  expiresAt: Date;
}

/** Confirmation envoyée au tuteur après son accord, avec le lien permanent de retrait (STU-062). */
export interface GuardianConsentGrantedMessage {
  to: string;
  /** Page de retrait du front ; le jeton est dans le fragment. */
  revokeUrl: string;
  studentEmail: string;
}

/** Envoi des emails transactionnels du module identity. */
export interface Mailer {
  sendMagicLink(message: MagicLinkMessage): Promise<void>;
  sendGuardianConsentRequest(message: GuardianConsentMessage): Promise<void>;
  sendGuardianConsentGranted(message: GuardianConsentGrantedMessage): Promise<void>;
}

/** Développement uniquement : affiche le lien dans la console au lieu de l'envoyer. */
export function createConsoleMailer(log: (line: string) => void = console.info): Mailer {
  return {
    async sendMagicLink({ to, url }) {
      log(`[dev] Lien de connexion pour ${to} : ${url}`);
    },
    async sendGuardianConsentRequest({ to, url, studentEmail }) {
      log(`[dev] Demande de consentement parental pour ${studentEmail}, envoyée à ${to} : ${url}`);
    },
    async sendGuardianConsentGranted({ to, revokeUrl, studentEmail }) {
      log(
        `[dev] Accord parental confirmé pour ${studentEmail} ; retrait pour ${to} : ${revokeUrl}`,
      );
    },
  };
}

/**
 * Développement et tests E2E : chaque email est ajouté au fichier, un objet JSON par ligne.
 * Les tests de bout en bout y lisent le lien magique comme un élève le lirait dans sa boîte.
 */
export function createFileOutboxMailer(file: string): Mailer {
  const write = (entry: Record<string, string>) =>
    appendFile(file, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
  return {
    async sendMagicLink({ to, url }) {
      await write({ kind: "magic_link", to, url });
    },
    async sendGuardianConsentRequest({ to, url, studentEmail }) {
      await write({ kind: "guardian_consent", to, url, studentEmail });
    },
    async sendGuardianConsentGranted({ to, revokeUrl, studentEmail }) {
      await write({ kind: "guardian_consent_granted", to, url: revokeUrl, studentEmail });
    },
  };
}

/**
 * Aucun fournisseur d'email UE n'est encore choisi (ADR-0004) : en production, l'API refuse
 * de démarrer plutôt que d'écrire des liens de connexion dans les journaux.
 */
export function createMailer(config: Pick<ApiConfig, "env" | "mailOutboxFile">): Mailer {
  if (config.env === "production") {
    throw new Error(
      "Aucun fournisseur d'email configuré : le lien magique est indisponible en production.",
    );
  }
  return config.mailOutboxFile
    ? createFileOutboxMailer(config.mailOutboxFile)
    : createConsoleMailer();
}
