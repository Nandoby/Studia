import { CreateDocumentResponse, DocumentSummary, type UploadMime } from "@studia/schemas";

/** Un fichier en cours de dépôt, tel que l'écran le montre. */
export interface UploadItem {
  key: number;
  name: string;
  phase: "waiting" | "sending" | "checking" | "failed";
  /** Progression de l'envoi au stockage, de 0 à 100. */
  percent: number;
  error: UploadError | null;
}

interface Options {
  /** Fichier reçu et contrôlé par l'API. */
  onReceived: (document: DocumentSummary, item: UploadItem) => void;
  onFailed: (item: UploadItem, error: UploadError) => void;
  /** Session expirée, ou compte qui n'a plus l'accès complet : la page redirige. */
  onRefused: (reason: "signed_out" | "access_required") => void;
}

interface Control {
  /** L'élève a annulé : le dépôt ne doit rien laisser, même s'il est déjà arrivé. */
  cancelled: boolean;
  /** La page s'est fermée : l'envoi s'arrête, mais un fichier déjà arrivé reste enregistré. */
  detached: boolean;
  abort?: (() => void) | undefined;
}

/** Nom annoncé à l'API : 255 caractères au plus (`CreateDocumentRequest`). */
const FILENAME_MAX = 255;
/** Coupe sans laisser la moitié d'un caractère hors du plan de base (emoji en fin de nom). */
/** Envoi sans aucun octet transmis pendant ce délai : connexion figée, le fichier suivant passe. */
const STALLED_MS = 60_000;

const announcedName = (name: string) => name.slice(0, FILENAME_MAX).replace(/[\uD800-\uDBFF]$/, "");

/**
 * Dépôt de fichiers en trois temps (STU-016, ADR-0011) : annonce à l'API, envoi direct au
 * stockage par l'URL signée, puis contrôle par l'API. Un fichier à la fois, dans l'ordre.
 */
export function useDocumentUpload(options: Options) {
  const items = ref<UploadItem[]>([]);
  const controls = new Map<number, Control>();
  let nextKey = 1;
  let queue: Promise<void> = Promise.resolve();

  const find = (key: number) => items.value.find((item) => item.key === key);
  const remove = (key: number) => {
    items.value = items.value.filter((item) => item.key !== key);
    controls.delete(key);
  };

  function fail(key: number, error: UploadError) {
    const item = find(key);
    if (!item) return;
    item.phase = "failed";
    item.error = error;
    options.onFailed(item, error);
  }

  /** Envoi au stockage. XMLHttpRequest : seul moyen de suivre la progression d'un envoi. */
  function put(url: string, mime: UploadMime, file: File, key: number) {
    return new Promise<void>((resolve, reject) => {
      const control = controls.get(key);
      if (!control || control.cancelled || control.detached) {
        return reject(new Error("cancelled"));
      }
      // Requête sans cookies (withCredentials reste à false) : le stockage est un autre site.
      const xhr = new XMLHttpRequest();
      control.abort = () => xhr.abort();
      xhr.open("PUT", url);
      // Un seul en-tête part au stockage : le type annoncé, quoi que contienne la réponse.
      xhr.setRequestHeader("content-type", mime);
      // Connexion figée sans erreur : sans ce délai, toute la file resterait en attente.
      let stalled = setTimeout(() => xhr.abort(), STALLED_MS);
      xhr.upload.onprogress = (event) => {
        clearTimeout(stalled);
        stalled = setTimeout(() => xhr.abort(), STALLED_MS);
        const item = find(key);
        if (item && event.lengthComputable) item.percent = percentOf(event.loaded, event.total);
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("upload_failed"));
      xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new Error("upload_failed"));
      xhr.onloadend = () => clearTimeout(stalled);
      xhr.send(file);
    });
  }

  /** Retire un dépôt annoncé qui n'ira pas au bout : il ne compte plus parmi ceux en attente. */
  const discard = (id: string) =>
    $fetch(`/v1/documents/${id}`, { method: "DELETE" }).catch(() => undefined);

  /**
   * Contrôle par l'API. Si sa réponse se perd (coupure, délai), le fichier a pu être accepté :
   * on relit le document avant de conclure à un échec, pour ne pas supprimer un fichier valide.
   */
  async function complete(id: string): Promise<DocumentSummary> {
    try {
      return DocumentSummary.parse(
        await $fetch(`/v1/documents/${id}/complete`, { method: "POST" }),
      );
    } catch (err) {
      const current = await $fetch(`/v1/documents/${id}`)
        .then((body) => DocumentSummary.parse(body))
        .catch(() => null);
      if (current?.received) return current;
      throw err;
    }
  }

  async function run(key: number, file: File) {
    const control = controls.get(key);
    const item = find(key);
    // Annulé pendant l'attente de son tour, ou page fermée.
    if (!control || !item || control.cancelled || control.detached) return;

    const check = checkFile(file);
    if (!check.ok) return fail(key, check.error);

    let documentId: string | undefined;
    try {
      item.phase = "sending";
      const announced = CreateDocumentResponse.parse(
        await $fetch("/v1/documents", {
          method: "POST",
          body: { filename: announcedName(file.name), mime: check.mime, bytes: file.size },
        }),
      );
      documentId = announced.document.id;
      await put(announced.upload.url, check.mime, file, key);
      item.phase = "checking";
      control.abort = undefined;
      const received = await complete(documentId);
      // Annulé pendant le contrôle : le fichier est arrivé, mais l'élève n'en veut plus.
      if (control.cancelled) return void (await discard(documentId));
      // Page fermée pendant le contrôle : le fichier est reçu, il reste enregistré.
      if (control.detached) return;
      options.onReceived(received, item);
      remove(key);
    } catch (err) {
      const silent = control.cancelled || control.detached;
      if (!silent) {
        const code = apiErrorCode(err);
        if (httpStatusOf(err) === 401) options.onRefused("signed_out");
        else if (code === "access_required") options.onRefused("access_required");
        // L'échec est montré tout de suite, sans attendre le ménage qui suit.
        else fail(key, uploadErrorOf(code));
      }
      if (documentId) await discard(documentId);
    }
  }

  /** Ajoute des fichiers à la file ; ils sont envoyés l'un après l'autre. */
  function add(files: readonly File[]) {
    for (const file of files) {
      const key = nextKey++;
      items.value.push({ key, name: file.name, phase: "waiting", percent: 0, error: null });
      controls.set(key, { cancelled: false, detached: false });
      queue = queue.then(() => run(key, file)).catch(() => undefined);
    }
  }

  /** Annule un envoi en cours ou en attente, ou retire de la liste un dépôt en échec. */
  function cancel(key: number) {
    const control = controls.get(key);
    if (control) {
      control.cancelled = true;
      control.abort?.();
    }
    remove(key);
  }

  // La page se ferme : les envois s'arrêtent. Un fichier déjà au contrôle n'est pas supprimé.
  onBeforeUnmount(() => {
    for (const control of controls.values()) {
      control.detached = true;
      control.abort?.();
    }
  });

  return { items, add, cancel };
}
