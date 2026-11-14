import { UPLOAD_TYPES, type UploadMime } from "@studia/schemas";

// Dépôt de fichiers côté navigateur (STU-016, ADR-0011). Ces contrôles évitent un aller-retour
// inutile et donnent un message immédiat ; la décision reste celle de l'API, qui relit le fichier.

/** Types proposés par le sélecteur de fichiers. */
export const UPLOAD_ACCEPT = Object.keys(UPLOAD_TYPES).join(",");

/** Fichiers en file au plus : l'API limite les dépôts en attente et les annonces par minute. */
export const MAX_FILES_QUEUED = 10;

/** Messages d'erreur d'un dépôt : clés de `documents.errors` dans les catalogues. */
export const UPLOAD_ERRORS = [
  "too_large",
  "unsupported_type",
  "empty",
  "rate_limited",
  "too_many_pending",
  "storage_unavailable",
  "generic",
] as const;
export type UploadError = (typeof UPLOAD_ERRORS)[number];

const BY_EXTENSION: Record<string, UploadMime> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

const isUploadMime = (type: string): type is UploadMime => Object.hasOwn(UPLOAD_TYPES, type);

export type FileCheck = { ok: true; mime: UploadMime } | { ok: false; error: UploadError };

/** Le fichier peut-il être annoncé à l'API ? Type et taille, d'après `UPLOAD_TYPES`. */
export function checkFile(file: { name: string; type: string; size: number }): FileCheck {
  // Certains appareils n'annoncent aucun type : l'extension sert alors d'indice. Un type annoncé
  // et refusé reste refusé, quelle que soit l'extension.
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  const guessed = file.type === "" ? BY_EXTENSION[extension] : undefined;
  const mime = isUploadMime(file.type) ? file.type : guessed;
  if (!mime) return { ok: false, error: "unsupported_type" };
  if (file.size < 1) return { ok: false, error: "empty" };
  if (file.size > UPLOAD_TYPES[mime].maxBytes) return { ok: false, error: "too_large" };
  return { ok: true, mime };
}

const API_ERRORS: readonly UploadError[] = [
  "too_large",
  "unsupported_type",
  "rate_limited",
  "too_many_pending",
  "storage_unavailable",
];

/** Message à montrer pour un code d'erreur de l'API ; tout code inconnu donne le message général. */
export function uploadErrorOf(code: string | undefined): UploadError {
  return API_ERRORS.find((known) => known === code) ?? "generic";
}

/** Les fichiers qui tiennent encore dans la file, et le nombre de ceux qui sont laissés de côté. */
export function takeFiles<T>(files: readonly T[], queued = 0): { kept: T[]; dropped: number } {
  const kept = files.slice(0, Math.max(0, MAX_FILES_QUEUED - queued));
  return { kept, dropped: files.length - kept.length };
}

/** Progression d'un envoi, en pourcentage entier. */
export function percentOf(sent: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((sent / total) * 100)));
}

const KIB = 1024;

/** Taille lisible (« 1,5 Mo ») ; les fichiers minuscules sont arrondis à 1 ko. */
export function formatBytes(bytes: number, locale: string): string {
  const mega = bytes >= KIB * KIB;
  const value = mega ? bytes / (KIB * KIB) : Math.max(1, bytes / KIB);
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: mega ? "megabyte" : "kilobyte",
    unitDisplay: "short",
    maximumFractionDigits: mega ? 1 : 0,
  }).format(value);
}
