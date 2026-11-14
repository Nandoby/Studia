/**
 * Type réel d'un fichier, lu dans ses premiers octets (« magic bytes »). Le type annoncé par
 * le navigateur et l'extension ne prouvent rien : un exécutable peut s'appeler photo.jpg.
 */
export type SniffedMime = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

/** Octets à lire pour reconnaître tous les types ci-dessus. */
export const SNIFF_BYTES = 64;

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, i) => bytes[offset + i] === byte);

const PNG = [0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a];
const PDF = ascii("%PDF-");
const PDF_MAX_OFFSET = 4;

export function sniffMime(bytes: Uint8Array): SniffedMime | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, PNG)) return "image/png";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  // Un PDF peut commencer par une marque d'ordre d'octets ou un saut de ligne, pas davantage :
  // chercher plus loin ferait passer pour un PDF un fichier qui en cite seulement l'en-tête.
  for (let i = 0; i <= PDF_MAX_OFFSET; i++) if (startsWith(bytes, PDF, i)) return "application/pdf";
  return null;
}
