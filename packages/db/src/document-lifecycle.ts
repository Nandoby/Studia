import { sql } from "drizzle-orm";
import { withUser, type Db } from "./client.ts";

/**
 * Clés de stockage d'un document (STU-016, ADR-0011). Le navigateur n'écrit que dans la zone
 * d'arrivée ; le fichier contrôlé est copié à sa place définitive, hors de sa portée.
 */
export const incomingKey = (ownerId: string, documentId: string) =>
  `incoming/${ownerId}/${documentId}`;
export const documentKey = (ownerId: string, documentId: string) =>
  `documents/${ownerId}/${documentId}`;

/**
 * Enregistre un fichier reçu et contrôlé (fonction SQL `studia_confirm_upload`, sous la RLS de
 * l'élève). Faux si le document n'est pas à lui, a déjà été confirmé, ou si le type et la
 * taille ne sont pas acceptés.
 */
export async function confirmUpload(
  apiDb: Db,
  userId: string,
  file: { documentId: string; mime: string; bytes: number },
): Promise<boolean> {
  const rows = await withUser(apiDb, userId, (tx) =>
    tx.execute<{ ok: boolean }>(
      sql`select studia_confirm_upload(${file.documentId}::uuid, ${file.mime}, ${file.bytes}::bigint) as ok`,
    ),
  );
  return rows[0]?.ok === true;
}
