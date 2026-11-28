import sharp from "sharp";
import type { PageImage } from "@studia/prompts";

/** Plus grand côté de l'image envoyée au modèle : assez pour lire une écriture manuscrite. */
export const MAX_EDGE_PX = 2000;
/**
 * Plus grand côté de la photo conservée dans le stockage (STU-094) : bien plus que ce que lit le
 * modèle, de quoi relire le document plus tard, et toujours sous la limite de dépôt en JPEG.
 */
export const STORED_MAX_EDGE_PX = 4096;
/**
 * Au-delà, l'image est refusée avant décodage : une image décodée pèse quatre octets par pixel,
 * et le worker en traite deux à la fois. 50 millions couvrent les photos de téléphone (48 Mpx).
 */
export const MAX_INPUT_PIXELS = 50_000_000;
const TIMEOUT_S = 30;

// Mémoire du worker : pas de cache entre deux photos, un seul fil de calcul par image.
sharp.cache(false);
sharp.concurrency(1);

/** L'image ne peut pas être décodée : fichier abîmé, trop grand, ou qui n'est pas une image. */
export class ImageError extends Error {
  override readonly name = "ImageError";
  constructor() {
    // Pas le message de la bibliothèque : il peut citer le contenu du fichier.
    super("image illisible");
  }
}

export interface PreparedImage {
  /** Copie qui remplace le fichier déposé : sans métadonnées, redressée, en JPEG. */
  stored: PageImage;
  /** Copie réduite envoyée au modèle. */
  model: PageImage;
}

const toJpeg = (source: Uint8Array, maxEdge: number, quality: number) =>
  sharp(source, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
    .timeout({ seconds: TIMEOUT_S })
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
    // Transparence d'un PNG ou d'un WebP : fond blanc, comme une feuille.
    .flatten({ background: "#ffffff" })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();

/**
 * Prépare une photo : redressée d'après son orientation, réencodée en JPEG. Le réencodage ne
 * garde aucune métadonnée (position GPS, appareil, date, commentaires) : rien de tout cela n'est
 * conservé dans le stockage (STU-094) ni ne part chez le fournisseur du modèle.
 */
export async function prepareImage(source: Uint8Array): Promise<PreparedImage> {
  try {
    const stored = await toJpeg(source, STORED_MAX_EDGE_PX, 90);
    // Tirée de la copie nettoyée : la photo d'origine n'est décodée qu'une fois.
    const model = await toJpeg(stored, MAX_EDGE_PX, 85);
    return {
      stored: { mime: "image/jpeg", data: stored },
      model: { mime: "image/jpeg", data: model },
    };
  } catch {
    throw new ImageError();
  }
}

/** Plus grand côté d'une illustration découpée (STU-101) : assez pour une carte lisible. */
export const FIGURE_MAX_EDGE_PX = 1200;
/** Marge ajoutée autour de la zone repérée, en part de l'image : le modèle serre un peu trop. */
const FIGURE_MARGIN = 0.015;

/**
 * Découpe une illustration dans la photo nettoyée. `box` en millièmes de l'image, comme rendu par
 * le repérage (`parseFigures`). La photo nettoyée n'a déjà plus de métadonnées ; le réencodage
 * n'en ajoute pas.
 */
export async function cropFigure(
  source: Uint8Array,
  box: readonly [number, number, number, number],
): Promise<{ data: Uint8Array; width: number; height: number }> {
  try {
    const image = sharp(source, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" });
    const { width: W = 0, height: H = 0 } = await image.metadata();
    const [x0, y0, x1, y1] = box.map((v) => v / 1000) as [number, number, number, number];
    const left = Math.max(0, Math.floor((x0 - FIGURE_MARGIN) * W));
    const top = Math.max(0, Math.floor((y0 - FIGURE_MARGIN) * H));
    const right = Math.min(W, Math.ceil((x1 + FIGURE_MARGIN) * W));
    const bottom = Math.min(H, Math.ceil((y1 + FIGURE_MARGIN) * H));
    const { data, info } = await sharp(source, { limitInputPixels: MAX_INPUT_PIXELS })
      .timeout({ seconds: TIMEOUT_S })
      .extract({ left, top, width: right - left, height: bottom - top })
      .resize({
        width: FIGURE_MAX_EDGE_PX,
        height: FIGURE_MAX_EDGE_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    throw new ImageError();
  }
}
