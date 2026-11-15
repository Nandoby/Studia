import type { ClaimedDocument } from "@studia/db";
import { LlmError, type LlmClient, type LlmRequest, type LlmResult } from "@studia/prompts";
import { createMemoryStore, StorageError } from "@studia/storage";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageError, MAX_EDGE_PX, MAX_INPUT_PIXELS, prepareImage } from "./image.ts";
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

const done = (text: string, stopReason: LlmResult["stopReason"] = "end"): LlmResult => ({
  text,
  model: "claude-sonnet-5-5",
  tier: "default",
  stopReason,
  usage: { inputTokens: 2000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 },
});

function setup(answer: LlmResult | Error = done("# Cours\n\n$a^2+b^2=c^2$")) {
  const files = createMemoryStore();
  files.put(DOC.storageKey, new Uint8Array([1, 2, 3]));
  const requests: LlmRequest[] = [];
  const llm: LlmClient = {
    // eslint-disable-next-line require-yield
    async *stream() {
      throw new Error("non utilisé");
    },
    async complete(request) {
      requests.push(request);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const store = {
    claim: vi.fn(async (): Promise<ClaimedDocument | null> => DOC),
    complete: vi.fn(async () => true),
    fail: vi.fn(async () => true),
  };
  const deps: IngestDeps = {
    store,
    files,
    llm,
    prepareImage: async () => ({ mime: "image/jpeg", data: new Uint8Array([9]) }),
  };
  return { deps, store, files, requests };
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
    expect(store.complete).toHaveBeenCalledWith(DOC.id, {
      ...A,
      pages: ["# Cours\n\n$a^2+b^2=c^2$"],
      model: "claude-sonnet-5-5",
      // 2000 × 2 $ + 500 × 10 $ par million, à 0,92 €.
      costMicroEur: 8280,
    });
    expect(store.fail).not.toHaveBeenCalled();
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
    const { deps, store, requests } = setup();
    deps.prepareImage = async () => {
      throw new ImageError();
    };
    expect(await processIngest(deps, DOC.id)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unreadable" });
    expect(requests).toHaveLength(0);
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
      read: async () => {
        throw new DOMException("délai dépassé", "TimeoutError");
      },
    };
    store.fail.mockClear();
    expect(await processIngest(deps, DOC.id, true)).toBe("failed");
    expect(store.fail).toHaveBeenCalledWith(DOC.id, { ...A, error: "unavailable" });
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

  it("réduit une grande photo et la réencode en JPEG", async () => {
    const source = await photo(4000, 3000).png().toBuffer();
    const prepared = await prepareImage(source);
    const meta = await sharp(prepared.data).metadata();
    expect(prepared.mime).toBe("image/jpeg");
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(MAX_EDGE_PX);
    expect(meta.height).toBe(1500);
  });

  it("n'agrandit pas une petite image", async () => {
    const prepared = await prepareImage(await photo(300, 200).webp().toBuffer());
    expect((await sharp(prepared.data).metadata()).width).toBe(300);
  });

  it("retire les métadonnées de la photo (position, appareil) et applique l'orientation", async () => {
    const source = await photo(400, 200)
      .withExif({ IFD0: { Make: "TelephoneSecret" }, IFD3: { GPSLatitudeRef: "N" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect(Buffer.from(source).includes("TelephoneSecret")).toBe(true);

    const prepared = await prepareImage(source);
    const meta = await sharp(prepared.data).metadata();
    expect(Buffer.from(prepared.data).includes("TelephoneSecret")).toBe(false);
    expect(meta.exif).toBeUndefined();
    // Orientation 6 : la photo est tournée d'un quart de tour.
    expect([meta.width, meta.height]).toEqual([200, 400]);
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
