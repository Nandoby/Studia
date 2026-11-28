/**
 * Stockage des fichiers déposés (STU-016, ADR-0011). Compatible S3, hébergé en UE (ADR-0002).
 * L'API et le worker ne connaissent que cette interface : S3 en vrai, mémoire dans les tests.
 */
export interface PresignedUpload {
  /** URL signée, valable quelques minutes, pour un envoi direct par le navigateur (PUT). */
  url: string;
  /** En-têtes que le navigateur doit envoyer tels quels : ils font partie de la signature. */
  headers: Record<string, string>;
}

export interface ObjectStore {
  /**
   * URL d'envoi pour un fichier d'un type et d'une taille annoncés. La taille est signée :
   * un envoi d'une autre taille est refusé par le stockage.
   */
  presignPut(
    key: string,
    file: { mime: string; bytes: number; expiresS: number },
  ): Promise<PresignedUpload>;
  /** Taille de l'objet, ou null s'il n'existe pas. */
  head(key: string): Promise<{ bytes: number } | null>;
  /** Les `length` premiers octets de l'objet (moins s'il est plus court). */
  readStart(key: string, length: number): Promise<Uint8Array>;
  /**
   * L'objet entier, en mémoire. Refuse (`StorageError` 413) un objet de plus de `maxBytes` :
   * l'appelant fixe la limite d'après ce qu'il attend, jamais d'après ce que le stockage annonce.
   */
  read(key: string, maxBytes: number): Promise<Uint8Array>;
  /**
   * Écrit un objet produit par le serveur (remplace l'objet existant). Réservé au worker :
   * le navigateur, lui, n'envoie que par URL signée.
   */
  write(key: string, content: Uint8Array, file: { mime: string }): Promise<void>;
  /** Copie côté stockage, sans faire transiter le fichier. */
  copy(from: string, to: string): Promise<void>;
  /** Sans erreur si l'objet n'existe pas. */
  delete(key: string): Promise<void>;
}

export class StorageError extends Error {
  override readonly name = "StorageError";
  constructor(
    readonly operation: string,
    readonly status: number,
  ) {
    // Ni URL ni clé dans le message : elles contiennent l'identifiant de l'élève.
    super(`stockage : ${operation} a échoué (${status})`);
  }
}
