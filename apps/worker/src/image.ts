import sharp from "sharp";
import type { PageImage } from "@studia/prompts";

/** Plus grand côté de l'image envoyée au modèle : assez pour lire une écriture manuscrite. */
export const MAX_EDGE_PX = 2000;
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

/**
 * Prépare une photo pour le modèle : redressée d'après son orientation, réduite, réencodée en
 * JPEG. Le réencodage ne garde aucune métadonnée (position GPS, appareil, date) : rien de tout
 * cela ne part chez le fournisseur du modèle.
 */
export async function prepareImage(source: Uint8Array): Promise<PageImage> {
  try {
    const data = await sharp(source, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
      .timeout({ seconds: TIMEOUT_S })
      .rotate()
      .resize({
        width: MAX_EDGE_PX,
        height: MAX_EDGE_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      // Transparence d'un PNG ou d'un WebP : fond blanc, comme une feuille.
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
    return { mime: "image/jpeg", data };
  } catch {
    throw new ImageError();
  }
}
