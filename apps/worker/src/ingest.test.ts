import type { ClaimedDocument } from "@studia/db";
import { LlmError, type LlmClient, type LlmRequest, type LlmResult } from "@studia/prompts";
import { createMemoryStore, StorageError } from "@studia/storage";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cropFigure,
  FIGURE_MAX_EDGE_PX,
  ImageError,
  MAX_EDGE_PX,
  MAX_INPUT_PIXELS,
  prepareImage,
  STORED_MAX_EDGE_PX,
} from "./image.ts";
import { IngestRetry, processIngest, type IngestDeps } from "./ingest.ts";

const DOC: ClaimedDocument = {
  id: "11111111-1111-4111-8111-111111111111",
  ownerId: "22222222-2222-4222-8222-222222222222",
  kind: "image",
  mime: "image/jpeg",
  storageKey: "documents/owner/doc",
  attempt: "2026-11-15 10:00:00.123456+00",
};
const A = { attempt: DOC.attempt };
/** Copie nettoyée rendue par la fausse préparation. */
const CLEAN = new Uint8Array([7, 7, 7, 7]);

const done = (text: string, stopReason: LlmResult["stopReason"] = "end"): LlmResult => ({
  text,
  model: "claude-sonnet-5-5",
  tier: "default",
  stopReason,
  usage: { inputTokens: 2000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 },
});

/** Repérage des illustrations (STU-101) : aucune, et sans coût, sauf indication contraire. */
const NO_FIGURES: LlmResult = {
  ...done('{"figures":[]}'),
  model: "claude-haiku-5-5",
  tier: "fast",
  usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
};

function setup(
  answer: LlmResult | Error = done("# Cours\n\n$a^2+b^2=c^2$"),
  figures: LlmResult | Error = NO_FIGURES,
) {
  const files = createMemoryStore();
  files.put(DOC.storageKey, new Uint8Array([1, 2, 3]));
  /** Demandes de lecture du texte ; le repérage des illustrations est noté à part. */
  const requests: LlmRequest[] = [];
  const locates: LlmRequest[] = [];
  const llm: LlmClient = {
    // eslint-disable-next-line require-yield
    async *stream() {
      throw new Error("non utilisé");
    },
    async complete(request) {
      const reply = request.task === "locate_figures" ? figures : answer;
      (request.task === "locate_figures" ? locates : requests).push(request);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  const store = {
    claim: vi.fn(async (): Promise<ClaimedDocument | null> => DOC),
    // Comme la base : les illustrations sont écrites pendant l'enregistrement.
    complete: vi.fn(
      async (_id: string, _result: unknown, write?: () => Promise<void>): Promise<boolean> => {
        await write?.();
        return true;
      },
    ),
    fail: vi.fn(async () => true),
    // Comme la base : `write` n'est appelé que si la lecture est toujours celle de ce worker.
    replaceFile: vi.fn(
      async (
        _id: string,
        _file: unknown,
        write: () => Promise<void>,
      ): Promise<"replaced" | "stale" | "gone"> => {
        await write();
        return "replaced";
      },
    ),
  };
  const deps: IngestDeps = {
    store,
    files,
    llm,
    prepareImage: async () => ({
      stored: { mime: "image/jpeg", data: CLEAN },
      model: { mime: "image/jpeg", data: new Uint8Array([9]) },
    }),
    cropFigure: vi.fn(async () => ({ data: new Uint8Array([5, 5]), width: 300, height: 200 })),
  };
  return { deps, store, files, requests, locates };
}

describe("lecture d'un document (STU-018)", () => {
  let logs: string[];
  beforeEach(() => {
    logs = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void logs.push(line));
  });
  afterEach(() => vi.restoreAllMocks());

  it("recopie la photo et enregistre une page, avec le modèle et le coût", async () => {
    const { deps, store, requests } = setup();

    expect(await processIngest(deps, DOC.id)).toBe("ready");

    expect(requests[0]?.task).toBe("transcribe");
    expect(JSON.stringify(requests[0]?.messages)).toContain('"media_type":"image/jpeg"');
    expect(store.complete).toHaveBeenCalledWith(
      DOC.id,
      {
        ...A,
        pages: ["# Cours\n\n$a^2+b^2=c^2$"],
        model: "claude-sonnet-5-5",
        // 2000 × 2 $ + 500 × 10 $ par million, à 0,92 €.
        costMicroEur: 8280,
        figures: [],
      },
      expect.any(Function),
    );
    expect(store.fail).not.toHaveBeenCalled();
  });

  it("repère les illustrations, les découpe dans la photo nettoyée et les range à part (STU-101)", async () => {
    const located = {
      ...NO_FIGURES,
      text: JSON.stringify({
        figures: [
          { label: "Carte de France", decorative: false, box: [100, 500, 600, 900] },
          { label: "Drapeau en coin", decorative: true, box: [800, 40, 950, 140] },
        ],
      }),
      usage: { inputTokens: 1000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    };
    const { deps, store, files, locates } = setup(undefined, located);
    // Reste d'une lecture précédente qui avait trouvé plus d'illustrations : effacé.
    files.put(`documents/${DOC.ownerId}/${DOC.id}/figures/7`, new Uint8Array([1]));
    expect(await processIngest(deps, DOC.id)).toBe("ready");

    expect(locates[0]?.task).toBe("locate_figures");
    expect(JSON.stringify(locates[0]?.messages)).toContain('"media_type":"image/jpeg"');
    // Découpées dans la photo nettoyée, dans l'ordre de lecture.
    expect(deps.cropFigure).toHaveBeenNthCalledWith(1, CLEAN, [800, 40, 950, 140]);
    const [, saved] = store.complete.mock.calls[0] ?? [];
    expect(saved).toMatchObject({
      figures: [
        { figureIndex: 1, pageIndex: 0, label: "Drapeau en coin", decorative: true },
        { figureIndex: 2, pageIndex: 0, label: "Carte de France", decorative: false },
      ],
    });
    // Le repérage s'ajoute au coût de la lecture.
    expect((saved as { costMicroEur: number }).costMicroEur).toBeGreaterThan(8280);
    expect(files.keys()).toEqual(
      expect.arrayContaining([
        `documents/${DOC.ownerId}/${DOC.id}/figures/1`,
        `documents/${DOC.ownerId}/${DOC.id}/figures/2`,
      ]),
    );
    expect(files.keys()).toHaveLength(3);
  });

  it("lit le texte même si le repérage des illustrations échoue ou si leur écriture tombe en panne", async () => {
    for (const figures of [new LlmError("rate_limited"), { ...NO_FIGURES, text: "illisible" }]) {
      const { deps, store } = setup(undefined, figures);
      expect(await processIngest(deps, DOC.id)).toBe("ready");
      expect(store.complete.mock.calls[0]?.[1]).toMatchObject({ figures: [] });
    }

    const located = {
      ...NO_FIGURES,
      text: '{"figures":[{"label":"Carte","box":[100,100,500,500]}]}',
    };
    const { deps, store } = setup(undefined, located);
    // Écriture des illustrations en panne : le texte est enregistré sans elles.
    store.complete.mockImplementationOnce(async (_id, _result, write) => {
      await write?.();
      throw new StorageError("write", 503);
    });
    deps.files = {
      ...createMemoryStore(),
      read: async () => new Uint8Array([1]),
      write: async (key: string) => {
        if (key.includes("/figures/")) throw new StorageError("write", 503);
      },
    };
    expect(await processIngest(deps, DOC.id)).toBe("ready");
    expect(store.complete).toHaveBeenLastCalledWith(
      DOC.id,
      expect.not.objectContaining({ figures: expect.anything() }),
    );
    expect(logs.join("\n")).toContain("figures_not_saved");
  });

  it("n'écrit jamais le texte du cours dans les journaux", async () => {
    const { deps } = setup(done("SECRET DU COURS"));
    await processIngest(deps, DOC.id);
    expect(logs.join("\n")).not.toContain("SECRET");
    expect(logs.join("\n")).toContain("transcribe-v1");
  });

  it("ne fait rien pour un document supprimé ou déjà lu", async () => {
    const { deps, store, requests } = setup();
    store.claim.mockResolvedValueOnce(null);
    expect(await processIngest(deps, DOC.id)).toBe("skipped");
    expect(requests).toHaveLength(0);
  });

  it("marque illisible une photo sans texte, en notant le coût", async () => {
    const { deps, store } = setup(done("[[ILLISIBLE]]"));
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, {
      ...A,
      error: "unreadable",
      model: "claude-sonnet-5-5",
      costMicroEur: 8280,
    });
    expect(store.complete).not.toHaveBeenCalled();
  });

  it("refuse un texte coupé plutôt que d'enregistrer une page incomplète", async () => {
    const { deps, store } = setup(done("# Début", "max_tokens"));
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, expect.objectContaining({ error: "too_long" }));
  });

  it("marque illisible un refus du modèle", async () => {
    const { deps, store } = setup(done("", "refusal"));
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(
      DOC.id,
      expect.objectContaining({ error: "unreadable" }),
    );
  });

  it("marque illisible un fichier qui n'est pas une image décodable, sans appeler le modèle", async () => {
    const { deps, store, files, requests } = setup();
    deps.prepareImage = async () => {
      throw new ImageError();
    };
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unreadable" });
    expect(requests).toHaveLength(0);
    // L'original, inutilisable, ne garde pas ses métadonnées jusqu'à la purge (STU-094).
    expect(files.keys()).toEqual([]);
  });

  it("garde le fichier d'une photo illisible si l'échec n'a pas pu être enregistré", async () => {
    const { deps, store, files } = setup();
    deps.prepareImage = async () => {
      throw new ImageError();
    };
    // Document repris par une autre lecture, ou supprimé : ce n'est plus à ce worker d'agir.
    store.fail.mockResolvedValueOnce(false);
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(files.keys()).toEqual([DOC.storageKey]);
  });

  it("marque illisible un fichier disparu du stockage", async () => {
    const { deps, store, files } = setup();
    await files.delete(DOC.storageKey);
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unreadable" });
  });

  it("laisse la file réessayer quand le modèle est saturé, puis échoue au dernier essai", async () => {
    const { deps, store } = setup(new LlmError("rate_limited"));
    await expect(processIngest(deps, DOC.id, false)).rejects.toBeInstanceOf(IngestRetry);
    expect(store.fail).not.toHaveBeenCalled();

    expect(await processIngest(deps, DOC.id, true)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unavailable" });
  });

  it("laisse la file réessayer quand le stockage est en panne", async () => {
    const { deps } = setup();
    deps.files = {
      ...createMemoryStore(),
      read: async () => {
        throw new StorageError("read", 503);
      },
    };
    await expect(processIngest(deps, DOC.id, false)).rejects.toBeInstanceOf(IngestRetry);
  });

  it("ne laisse pas le document « en cours » après une erreur inattendue", async () => {
    // Réseau coupé : `fetch` lève une erreur qui n'est ni du stockage ni du modèle.
    const { deps, store } = setup(new TypeError("fetch failed"));
    await expect(processIngest(deps, DOC.id, false)).rejects.toBeInstanceOf(IngestRetry);
    expect(await processIngest(deps, DOC.id, true)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unavailable" });

    deps.files = {
      ...createMemoryStore(),
      read: async () => {
        throw new DOMException("délai dépassé", "TimeoutError");
      },
    };
    store.fail.mockClear();
    expect(await processIngest(deps, DOC.id, true)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unavailable" });
  });

  it("remplace la photo stockée par sa copie nettoyée avant d'appeler le modèle (STU-094)", async () => {
    const { deps, store, files } = setup();
    let storedWhenCalled: Uint8Array | undefined;
    const llm = deps.llm as LlmClient;
    const complete = llm.complete.bind(llm);
    llm.complete = async (request) => {
      storedWhenCalled = await files.read(DOC.storageKey, 100);
      return complete(request);
    };

    expect(await processIngest(deps, DOC.id)).toBe("ready");
    expect(storedWhenCalled).toEqual(CLEAN);
    expect(await files.read(DOC.storageKey, 100)).toEqual(CLEAN);
    expect(store.replaceFile).toHaveBeenCalledWith(
      DOC.id,
      { ...A, mime: "image/jpeg", bytes: CLEAN.byteLength },
      expect.any(Function),
    );
  });

  it("garde la copie réduite si la copie nettoyée dépasse la limite de dépôt", async () => {
    const { deps, store, files } = setup();
    const model = { mime: "image/jpeg" as const, data: new Uint8Array([9]) };
    deps.prepareImage = async () => ({
      stored: { mime: "image/jpeg", data: new Uint8Array(20 * 1024 * 1024 + 1) },
      model,
    });
    expect(await processIngest(deps, DOC.id)).toBe("ready");
    expect(await files.read(DOC.storageKey, 100)).toEqual(model.data);
    expect(store.replaceFile).toHaveBeenCalledWith(
      DOC.id,
      { ...A, mime: "image/jpeg", bytes: 1 },
      expect.any(Function),
    );
  });

  it("n'écrit rien et s'arrête si le document a été supprimé ou repris entre-temps", async () => {
    for (const verdict of ["gone", "stale"] as const) {
      const { deps, store, files, requests } = setup();
      store.replaceFile.mockResolvedValueOnce(verdict);
      expect(await processIngest(deps, DOC.id)).toBe("skipped");
      expect(await files.read(DOC.storageKey, 100)).toEqual(new Uint8Array([1, 2, 3]));
      expect(requests).toHaveLength(0);
      expect(store.complete).not.toHaveBeenCalled();
    }
  });

  it("réessaie si la copie nettoyée ne peut pas être écrite, sans appeler le modèle", async () => {
    const { deps, store, requests } = setup();
    deps.files = {
      ...createMemoryStore(),
      read: async () => new Uint8Array([1, 2, 3]),
      write: async () => {
        throw new StorageError("write", 503);
      },
    };
    await expect(processIngest(deps, DOC.id, false)).rejects.toBeInstanceOf(IngestRetry);
    expect(await processIngest(deps, DOC.id, true)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unavailable" });
    expect(requests).toHaveLength(0);
    expect(logs.join("\n")).toContain("metadata_retained");
  });

  it("n'insiste pas sur une erreur définitive du modèle", async () => {
    const { deps, store } = setup(new LlmError("invalid_request"));
    expect(await processIngest(deps, DOC.id, false)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unavailable" });
  });

  it("échoue proprement sans clé de modèle ou sans stockage", async () => {
    const { deps, store } = setup();
    deps.llm = null;
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unavailable" });
  });

  it("ne lit pas encore les PDF", async () => {
    const { deps, store, requests } = setup();
    store.claim.mockResolvedValueOnce({ ...DOC, kind: "pdf", mime: "application/pdf" });
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unsupported" });
    expect(requests).toHaveLength(0);
  });
});

describe("préparation d'une photo", () => {
  const photo = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: "#336699" } });

  it("réduit une grande photo pour le modèle et la réencode en JPEG", async () => {
    const source = await photo(4000, 3000).png().toBuffer();
    const { model } = await prepareImage(source);
    const meta = await sharp(model.data).metadata();
    expect(model.mime).toBe("image/jpeg");
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(MAX_EDGE_PX);
    expect(meta.height).toBe(1500);
  });

  it("garde dans le stockage une copie en JPEG plus fine, bornée elle aussi", async () => {
    const { stored } = await prepareImage(await photo(6000, 3000).png().toBuffer());
    const meta = await sharp(stored.data).metadata();
    expect(stored.mime).toBe("image/jpeg");
    expect(meta.format).toBe("jpeg");
    expect([meta.width, meta.height]).toEqual([STORED_MAX_EDGE_PX, 2048]);

    const small = await prepareImage(await photo(3000, 2000).webp().toBuffer());
    expect((await sharp(small.stored.data).metadata()).width).toBe(3000);
  });

  it("n'agrandit pas une petite image", async () => {
    const prepared = await prepareImage(await photo(300, 200).webp().toBuffer());
    expect((await sharp(prepared.model.data).metadata()).width).toBe(300);
    expect((await sharp(prepared.stored.data).metadata()).width).toBe(300);
  });

  it("retire des deux copies les métadonnées (position, appareil) et applique l'orientation", async () => {
    const source = await photo(400, 200)
      .withExif({
        IFD0: { Make: "TelephoneSecret" },
        IFD3: { GPSLatitudeRef: "N", GPSLatitude: "48/1 51/1 24/1" },
      })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect(Buffer.from(source).includes("TelephoneSecret")).toBe(true);

    const prepared = await prepareImage(source);
    for (const copy of [prepared.stored, prepared.model]) {
      const meta = await sharp(copy.data).metadata();
      expect(Buffer.from(copy.data).includes("TelephoneSecret")).toBe(false);
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.iptc).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
      // Orientation 6 : la photo est tournée d'un quart de tour.
      expect([meta.width, meta.height]).toEqual([200, 400]);
    }
  });

  it("retire le profil de couleur et les commentaires d'un JPEG", async () => {
    const jpeg = await photo(300, 200).withIccProfile("p3").jpeg().toBuffer();
    // Segment COM (FF FE) glissé juste après le marqueur de début d'image.
    const text = Buffer.from("CommentaireSecret");
    const length = Buffer.from([0, text.byteLength + 2]);
    const source = Buffer.concat([
      jpeg.subarray(0, 2),
      Buffer.from([0xff, 0xfe]),
      length,
      text,
      jpeg.subarray(2),
    ]);
    expect((await sharp(source).metadata()).icc).toBeDefined();

    const { stored } = await prepareImage(source);
    const meta = await sharp(stored.data).metadata();
    expect(meta.icc).toBeUndefined();
    expect(meta.comments).toBeUndefined();
    expect(Buffer.from(stored.data).includes("CommentaireSecret")).toBe(false);
  });

  it("retire aussi les métadonnées d'un PNG ou d'un WebP", async () => {
    for (const format of ["png", "webp"] as const) {
      const source = await photo(300, 200)
        .withExif({ IFD0: { Make: "TelephoneSecret" } })
        .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/">LieuSecret</x:xmpmeta>')
        .toFormat(format)
        .toBuffer();
      expect(Buffer.from(source).includes("TelephoneSecret")).toBe(true);
      const { stored } = await prepareImage(source);
      expect(Buffer.from(stored.data).includes("TelephoneSecret")).toBe(false);
      expect(Buffer.from(stored.data).includes("LieuSecret")).toBe(false);
    }
  });

  it("découpe une illustration avec une petite marge, réduite et sans métadonnées (STU-101)", async () => {
    const source = await photo(4000, 3000).jpeg().toBuffer();
    const crop = await cropFigure(source, [100, 100, 300, 300]);
    const meta = await sharp(crop.data).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.exif).toBeUndefined();
    // 20 % de 4000 plus 1,5 % de marge de chaque côté : 920 px, sous la limite.
    expect([crop.width, crop.height]).toEqual([meta.width, meta.height]);
    expect(crop.width).toBe(920);
    const big = await cropFigure(source, [0, 0, 900, 900]);
    expect(Math.max(big.width, big.height)).toBe(FIGURE_MAX_EDGE_PX);
    await expect(cropFigure(Buffer.from("pas une image"), [0, 0, 500, 500])).rejects.toBeInstanceOf(
      ImageError,
    );
  });

  it("refuse avant décodage une image aux dimensions démesurées", async () => {
    // Quelques kilo-octets sur le disque, plus de 50 millions de pixels une fois décodée.
    const side = Math.ceil(Math.sqrt(MAX_INPUT_PIXELS)) + 100;
    const huge = await sharp({
      create: { width: side, height: side, channels: 3, background: "#ffffff" },
      limitInputPixels: false,
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(huge.byteLength).toBeLessThan(1024 * 1024);
    await expect(prepareImage(huge)).rejects.toBeInstanceOf(ImageError);
  }, 30_000);

  it("refuse un fichier qui n'est pas une image, sans détail", async () => {
    const error = await prepareImage(Buffer.from("<html>pas une image</html>")).catch((e) => e);
    expect(error).toBeInstanceOf(ImageError);
    expect((error as Error).message).toBe("image illisible");
  });
});
