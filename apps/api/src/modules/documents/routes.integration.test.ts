import { randomUUID } from "node:crypto";
import {
  claimDocumentIngest,
  completeDocumentIngest,
  createDb,
  documents,
  eq,
  failDocumentIngest,
  figureKey,
  users,
} from "@studia/db";
import { createTestDatabase, type TestDatabase } from "@studia/db/testing";
import {
  CreateDocumentResponse,
  DocumentFigures,
  DocumentList,
  DocumentPages,
  DocumentSummary,
} from "@studia/schemas";
import { createMemoryStore, createS3Store, StorageError, type MemoryStore } from "@studia/storage";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthService } from "../identity/auth.ts";
import { documentRoutes } from "./routes.ts";

try {
  process.loadEnvFile(new URL("../../../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

const MIB = 1024 * 1024;
const PDF = new TextEncoder().encode("%PDF-1.7\n" + "x".repeat(2000));
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array<number>(500).fill(1)]);
const EXE = new TextEncoder().encode("MZ" + "x".repeat(2000));

describe.skipIf(!baseUrl)("dépôt de fichiers (STU-016)", () => {
  let testDb: TestDatabase;
  let owner: ReturnType<typeof createDb>;
  let apiPool: ReturnType<typeof createDb>;
  let store: MemoryStore;
  let app: Hono;
  let allowed = true;
  let queued: string[] = [];
  let queueDown = false;
  /** Règle de débit refusée (morceau de sa clé), pour en tester une seule. */
  let limited: string | null = null;

  // Session factice : l'identité vient d'un en-tête de test. Base et RLS sont réelles.
  const auth: AuthService = {
    handler: async () => new Response(null, { status: 404 }),
    getSession: async (headers) => {
      const userId = headers.get("x-test-user");
      return userId ? { userId, headers: null } : null;
    },
  };

  async function newUser(ageBand: "adult" | null = "adult") {
    const id = randomUUID();
    await owner.db.insert(users).values({ id, email: `${id}@example.test`, ageBand });
    return id;
  }

  const call = (userId: string | null, method: string, path = "", body?: unknown) =>
    app.request(`/v1/documents${path}`, {
      method,
      headers: {
        ...(userId ? { "x-test-user": userId } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const announce = (userId: string, file: object = {}) =>
    call(userId, "POST", "", {
      filename: "Cours de maths.pdf",
      mime: "application/pdf",
      bytes: PDF.byteLength,
      ...file,
    });

  /** Annonce, envoi (à la place du navigateur) et contrôle : renvoie l'identifiant et la réponse. */
  async function deposit(userId: string, content: Uint8Array, file: object = {}) {
    const res = await announce(userId, { bytes: content.byteLength, ...file });
    const { document } = CreateDocumentResponse.parse(await res.json());
    store.put(`incoming/${userId}/${document.id}`, content);
    return { id: document.id, res: await call(userId, "POST", `/${document.id}/complete`) };
  }

  const rowOf = async (id: string) =>
    (await owner.db.select().from(documents).where(eq(documents.id, id)))[0];

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 1 });
    apiPool = createDb(testDb.urlAs("studia_api"), { max: 4 });
  }, 60_000);

  beforeEach(() => {
    store = createMemoryStore();
    allowed = true;
    queued = [];
    queueDown = false;
    limited = null;
    app = new Hono().route(
      "/v1/documents",
      documentRoutes({
        auth,
        apiDb: apiPool.db,
        store,
        rateLimit: async (key) => allowed && !(limited !== null && key.includes(limited)),
        ingest: {
          enqueue: async (id) => {
            if (queueDown) throw new Error("Redis");
            queued.push(id);
          },
        },
      }),
    );
  });

  afterAll(async () => {
    await owner?.close();
    await apiPool?.close();
    await testDb?.drop();
  });

  it("exige une session", async () => {
    expect((await call(null, "GET")).status).toBe(401);
    expect((await call(null, "POST", "", {})).status).toBe(401);
    expect((await call(null, "DELETE", `/${randomUUID()}`)).status).toBe(401);
  });

  it("annonce un fichier : ligne créée, URL d'envoi vers la zone d'arrivée, pas de clé exposée", async () => {
    const user = await newUser();
    const res = await announce(user);
    expect(res.status).toBe(201);
    const text = await res.text();
    const body = CreateDocumentResponse.parse(JSON.parse(text));

    expect(body.document).toMatchObject({
      kind: "pdf",
      title: "Cours de maths",
      mime: "application/pdf",
      received: false,
    });
    expect(body.upload.url).toContain(`incoming/${user}/${body.document.id}`);
    expect(body.upload.headers).toEqual({ "content-type": "application/pdf" });
    expect(text).not.toContain("storageKey");
    expect((await rowOf(body.document.id))?.storageKey).toBeNull();
  });

  it("refuse une annonce invalide, un type non accepté ou un fichier trop gros", async () => {
    const user = await newUser();
    expect((await announce(user, { mime: "application/zip" })).status).toBe(422);
    expect((await announce(user, { mime: "image/svg+xml" })).status).toBe(422);
    expect((await announce(user, { bytes: 0 })).status).toBe(422);
    expect((await announce(user, { filename: "   " })).status).toBe(422);

    const bigImage = await announce(user, { mime: "image/png", bytes: 20 * MIB + 1 });
    expect(bigImage.status).toBe(413);
    expect(await bigImage.json()).toEqual({ error: "too_large" });
    expect((await announce(user, { bytes: 100 * MIB + 1 })).status).toBe(413);
    expect((await announce(user, { bytes: 100 * MIB })).status).toBe(201);
  });

  it("refuse le dépôt sans accès complet (âge non déclaré)", async () => {
    const user = await newUser(null);
    const res = await announce(user);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "access_required" });
  });

  it("limite le débit et le nombre de dépôts en attente", async () => {
    const user = await newUser();
    allowed = false;
    expect((await announce(user)).status).toBe(429);
    allowed = true;
    for (let i = 0; i < 10; i++) expect((await announce(user)).status).toBe(201);
    const res = await announce(user);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "too_many_pending" });
  });

  it("contrôle le fichier reçu, le range à sa place définitive et l'enregistre", async () => {
    const user = await newUser();
    const { id, res } = await deposit(user, PDF);
    expect(res.status).toBe(200);
    expect(DocumentSummary.parse(await res.json())).toMatchObject({
      id,
      kind: "pdf",
      received: true,
      bytes: PDF.byteLength,
    });

    // La zone d'arrivée est vidée : l'URL d'envoi ne mène plus au fichier retenu.
    expect(store.keys()).toEqual([`documents/${user}/${id}`]);
    const row = await rowOf(id);
    expect(row).toMatchObject({
      storageKey: `documents/${user}/${id}`,
      mime: "application/pdf",
      bytes: PDF.byteLength,
      status: "uploaded",
    });
    expect(row?.retentionUntil?.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    // Demandé deux fois : même réponse, rien n'est refait.
    const again = await call(user, "POST", `/${id}/complete`);
    expect(again.status).toBe(200);
  });

  it("retient le type réel du fichier, pas celui annoncé", async () => {
    const user = await newUser();
    const { id, res } = await deposit(user, JPEG, { filename: "photo.png", mime: "image/png" });
    expect(res.status).toBe(200);
    expect(await rowOf(id)).toMatchObject({ mime: "image/jpeg", kind: "image" });

    // Un PDF annoncé comme image : accepté comme PDF, c'est bien un type autorisé.
    const pdf = await deposit(user, PDF, { filename: "scan.jpg", mime: "image/jpeg" });
    expect(await rowOf(pdf.id)).toMatchObject({ mime: "application/pdf", kind: "pdf" });
  });

  it("refuse et efface un fichier dont le contenu n'est pas d'un type accepté", async () => {
    const user = await newUser();
    const { id, res } = await deposit(user, EXE, { filename: "photo.jpg", mime: "image/jpeg" });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "unsupported_type" });
    expect(store.keys()).toEqual([]);
    expect(await rowOf(id)).toBeUndefined();
  });

  it("refuse et efface un fichier plus gros qu'annoncé", async () => {
    const user = await newUser();
    const res = await announce(user, { mime: "image/jpeg", filename: "p.jpg", bytes: 1000 });
    const { document } = CreateDocumentResponse.parse(await res.json());
    const big = new Uint8Array(20 * MIB + 1);
    big.set(JPEG);
    store.put(`incoming/${user}/${document.id}`, big);

    const done = await call(user, "POST", `/${document.id}/complete`);
    expect(done.status).toBe(413);
    expect(store.keys()).toEqual([]);
    expect(await rowOf(document.id)).toBeUndefined();
  });

  it("répond « fichier absent » tant que l'envoi n'est pas arrivé, sans rien effacer", async () => {
    const user = await newUser();
    const { document } = CreateDocumentResponse.parse(await (await announce(user)).json());
    const res = await call(user, "POST", `/${document.id}/complete`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "file_missing" });
    expect(await rowOf(document.id)).toBeDefined();
  });

  it("ne laisse ni voir, ni confirmer, ni supprimer le document d'un autre élève", async () => {
    const user = await newUser();
    const other = await newUser();
    const { id } = await deposit(user, PDF);
    const pending = CreateDocumentResponse.parse(await (await announce(user)).json()).document.id;
    store.put(`incoming/${user}/${pending}`, PDF);

    expect((await call(other, "GET", `/${id}`)).status).toBe(404);
    expect((await call(other, "POST", `/${pending}/complete`)).status).toBe(404);
    expect((await call(other, "DELETE", `/${id}`)).status).toBe(404);
    expect(DocumentList.parse(await (await call(other, "GET")).json()).documents).toEqual([]);
    expect(await rowOf(id)).toBeDefined();
    expect((await rowOf(pending))?.storageKey).toBeNull();
    expect((await call(user, "GET", "/pas-un-uuid")).status).toBe(404);
  });

  const photo = { filename: "cahier.jpg", mime: "image/jpeg" };

  /** Ce que fait le worker : prise en charge, puis texte lu ou échec. */
  async function workerReads(id: string, pages: string[] | "unreadable") {
    const claimed = await claimDocumentIngest(owner.db, id);
    if (!claimed) throw new Error("document non pris en charge");
    const { attempt } = claimed;
    if (pages === "unreadable") {
      await failDocumentIngest(owner.db, id, { attempt, error: "unreadable" });
    } else {
      await completeDocumentIngest(owner.db, id, { attempt, pages, model: "m", costMicroEur: 5 });
    }
  }

  it("plafonne par jour les photos, lues sans crédit, pas les PDF", async () => {
    const user = await newUser();
    limited = "createImage";
    const res = await announce(user, { ...photo, bytes: JPEG.byteLength });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
    expect((await announce(user)).status).toBe(201);
  });

  it("met en file la lecture d'une photo reçue, pas celle d'un PDF", async () => {
    const user = await newUser();
    const image = await deposit(user, JPEG, photo);
    expect(DocumentSummary.parse(await image.res.json())).toMatchObject({
      reading: "pending",
      readingError: null,
    });
    const pdf = await deposit(user, PDF);
    expect(DocumentSummary.parse(await pdf.res.json()).reading).toBe("unsupported");
    expect(queued).toEqual([image.id]);

    // Un second contrôle du même document ne le remet pas en file.
    await call(user, "POST", `/${image.id}/complete`);
    expect(queued).toEqual([image.id]);
  });

  it("garde le dépôt si la file est indisponible", async () => {
    queueDown = true;
    const user = await newUser();
    const { res } = await deposit(user, JPEG, photo);
    expect(res.status).toBe(200);
    expect(DocumentSummary.parse(await res.json())).toMatchObject({
      received: true,
      reading: "pending",
    });
  });

  it("rend le texte lu à son propriétaire seulement, une fois la lecture finie", async () => {
    const user = await newUser();
    const other = await newUser();
    const { id } = await deposit(user, JPEG, photo);
    expect((await call(user, "GET", `/${id}/pages`)).status).toBe(409);

    await workerReads(id, ["# Pythagore\n\n$a^2+b^2=c^2$"]);

    const res = await call(user, "GET", `/${id}/pages`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(DocumentPages.parse(await res.json())).toEqual({
      pages: [{ index: 0, text: "# Pythagore\n\n$a^2+b^2=c^2$" }],
    });
    const text = await (await call(user, "GET", `/${id}`)).text();
    expect(DocumentSummary.parse(JSON.parse(text)).reading).toBe("ready");
    // Ni le coût ni le modèle ne sortent de l'API.
    expect(text).not.toMatch(/ingest|cost|model/i);

    expect((await call(other, "GET", `/${id}/pages`)).status).toBe(404);
    expect((await call(user, "GET", "/pas-un-id/pages")).status).toBe(404);
    expect((await call(null, "GET", `/${id}/pages`)).status).toBe(401);
  });

  it("rend la photo du cours à son propriétaire, une fois lue, avec son type réel (STU-098)", async () => {
    const user = await newUser();
    const other = await newUser();
    const { id } = await deposit(user, JPEG, photo);
    // Pas encore lue : la photo stockée peut encore porter ses métadonnées (STU-094).
    expect((await call(user, "GET", `/${id}/file`)).status).toBe(409);

    await workerReads(id, ["# Pythagore"]);
    const res = await call(user, "GET", `/${id}/file`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(JPEG))).toBe(true);

    expect((await call(other, "GET", `/${id}/file`)).status).toBe(404);
    expect((await call(user, "GET", "/pas-un-id/file")).status).toBe(404);
    expect((await call(null, "GET", `/${id}/file`)).status).toBe(401);

    // Un PDF n'a pas encore de photo à montrer (STU-092).
    const pdf = await deposit(user, PDF);
    expect((await call(user, "GET", `/${pdf.id}/file`)).status).toBe(404);

    // Limite de débit par compte.
    limited = "file";
    expect((await call(user, "GET", `/${id}/file`)).status).toBe(429);
  });

  /** Lecture finie par le worker, avec ses illustrations écrites dans le stockage (STU-101). */
  async function readWithFigures(userId: string, id: string, count: number) {
    const attempt = (await claimDocumentIngest(owner.db, id))?.attempt as string;
    const figures = Array.from({ length: count }, (_, i) => ({
      figureIndex: i + 1,
      pageIndex: 0,
      label: `Figure ${i + 1}`,
      decorative: i === 0,
      width: 300,
      height: 200,
    }));
    await completeDocumentIngest(
      owner.db,
      id,
      { attempt, pages: ["# Cours"], model: "m", costMicroEur: 1, figures },
      async () => {
        for (const f of figures) store.put(figureKey(userId, id, f.figureIndex), JPEG);
      },
    );
  }

  it("liste et rend les illustrations du cours à leur seul propriétaire (STU-101)", async () => {
    const user = await newUser();
    const other = await newUser();
    const { id } = await deposit(user, JPEG, photo);
    expect((await call(user, "GET", `/${id}/figures`)).status).toBe(409);
    await readWithFigures(user, id, 2);

    const list = await call(user, "GET", `/${id}/figures`);
    expect(list.status).toBe(200);
    expect(DocumentFigures.parse(await list.json()).figures).toEqual([
      { index: 1, page: 0, label: "Figure 1", decorative: true, width: 300, height: 200 },
      { index: 2, page: 0, label: "Figure 2", decorative: false, width: 300, height: 200 },
    ]);
    const image = await call(user, "GET", `/${id}/figures/2`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/jpeg");
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");

    // Rang inconnu, mal formé, élève d'à côté, sans session : rien.
    for (const path of [
      `/${id}/figures/3`,
      `/${id}/figures/0`,
      `/${id}/figures/x`,
      `/${id}/figures/1.5`,
    ]) {
      expect((await call(user, "GET", path)).status).toBe(404);
    }
    expect((await call(other, "GET", `/${id}/figures`)).status).toBe(404);
    expect((await call(other, "GET", `/${id}/figures/1`)).status).toBe(404);
    expect((await call(null, "GET", `/${id}/figures/1`)).status).toBe(401);
    limited = "figure";
    expect((await call(user, "GET", `/${id}/figures/1`)).status).toBe(429);
  });

  it("efface les illustrations avec le document, y compris un rang pas encore en base", async () => {
    const user = await newUser();
    const { id } = await deposit(user, JPEG, photo);
    await readWithFigures(user, id, 2);
    // Écrite par un worker pendant la suppression, pas encore enregistrée.
    store.put(figureKey(user, id, 5), JPEG);
    expect((await call(user, "DELETE", `/${id}`)).status).toBe(204);
    expect(store.keys().filter((key) => key.includes(id))).toEqual([]);
  });

  it("ne rend jamais comme image un fichier stocké qui n'en est pas une", async () => {
    const user = await newUser();
    const { id } = await deposit(user, JPEG, photo);
    await workerReads(id, ["# Pythagore"]);
    const row = await rowOf(id);
    store.put(row?.storageKey as string, new TextEncoder().encode("<html>pas une image</html>"));
    expect((await call(user, "GET", `/${id}/file`)).status).toBe(404);
  });

  it("donne le motif d'une lecture en échec, jamais un texte libre", async () => {
    const user = await newUser();
    const { id } = await deposit(user, JPEG, photo);
    await workerReads(id, "unreadable");
    const read = async () =>
      DocumentSummary.parse(await (await call(user, "GET", `/${id}`)).json());
    expect(await read()).toMatchObject({ reading: "failed", readingError: "unreadable" });

    await owner.db.update(documents).set({ error: "détail interne" }).where(eq(documents.id, id));
    expect((await read()).readingError).toBe("unavailable");
    expect((await call(user, "GET", `/${id}/pages`)).status).toBe(409);
  });

  it("supprime le texte lu avec le document", async () => {
    const user = await newUser();
    const { id } = await deposit(user, JPEG, photo);
    await workerReads(id, ["texte"]);
    expect((await call(user, "DELETE", `/${id}`)).status).toBe(204);
    expect((await call(user, "GET", `/${id}/pages`)).status).toBe(404);
  });

  it("liste les documents reçus, sans les dépôts en attente", async () => {
    const user = await newUser();
    const first = await deposit(user, PDF);
    const second = await deposit(user, JPEG, { filename: "photo.jpg", mime: "image/jpeg" });
    await announce(user);

    const list = DocumentList.parse(await (await call(user, "GET")).json());
    expect(list.documents.map((d) => d.id).sort()).toEqual([first.id, second.id].sort());
    const one = await call(user, "GET", `/${first.id}`);
    expect(DocumentSummary.parse(await one.json()).title).toBe("Cours de maths");
  });

  it("supprime le document et son fichier", async () => {
    const user = await newUser();
    const { id } = await deposit(user, PDF);
    expect((await call(user, "DELETE", `/${id}`)).status).toBe(204);
    expect(store.keys()).toEqual([]);
    expect(await rowOf(id)).toBeUndefined();
    expect((await call(user, "DELETE", `/${id}`)).status).toBe(404);
  });

  it("traite un identifiant en majuscules comme le même document, fichier compris", async () => {
    const user = await newUser();
    const { document } = CreateDocumentResponse.parse(await (await announce(user)).json());
    store.put(`incoming/${user}/${document.id}`, PDF);
    const upper = document.id.toUpperCase();
    expect((await call(user, "POST", `/${upper}/complete`)).status).toBe(200);
    expect(store.keys()).toEqual([`documents/${user}/${document.id}`]);
    expect((await call(user, "DELETE", `/${upper}`)).status).toBe(204);
    expect(store.keys()).toEqual([]);
  });

  it("garde la ligne si le fichier n'a pas pu être supprimé", async () => {
    const user = await newUser();
    const { id } = await deposit(user, PDF);
    store.delete = async () => {
      throw new StorageError("delete", 500);
    };
    expect((await call(user, "DELETE", `/${id}`)).status).toBe(503);
    expect(await rowOf(id)).toBeDefined();
  });

  it("ne mène qu'un contrôle à la fois pour un même document", async () => {
    const user = await newUser();
    const { document } = CreateDocumentResponse.parse(await (await announce(user)).json());
    store.put(`incoming/${user}/${document.id}`, PDF);
    const copy = store.copy;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    store.copy = async (from, to) => {
      await held;
      return copy(from, to);
    };
    const first = call(user, "POST", `/${document.id}/complete`);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const second = await call(user, "POST", `/${document.id}/complete`);
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "in_progress" });
    release();
    expect((await first).status).toBe(200);
  });

  it("limite le débit des contrôles", async () => {
    const user = await newUser();
    allowed = false;
    expect((await call(user, "POST", `/${randomUUID()}/complete`)).status).toBe(429);
  });

  it("répond 503 si le stockage est absent ou en panne, sans enregistrer le fichier", async () => {
    const user = await newUser();
    const { document } = CreateDocumentResponse.parse(await (await announce(user)).json());
    store.put(`incoming/${user}/${document.id}`, PDF);
    store.copy = async () => {
      throw new StorageError("copy", 500);
    };
    const res = await call(user, "POST", `/${document.id}/complete`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "storage_unavailable" });
    expect((await rowOf(document.id))?.storageKey).toBeNull();

    const bare = new Hono().route("/v1/documents", documentRoutes({ auth, apiDb: apiPool.db }));
    const none = await bare.request("/v1/documents", { headers: { "x-test-user": user } });
    expect(none.status).toBe(503);
  });

  it("la base refuse une confirmation hors des types et tailles acceptés", async () => {
    const user = await newUser();
    const { document } = CreateDocumentResponse.parse(await (await announce(user)).json());
    const { confirmUpload } = await import("@studia/db");
    const confirm = (mime: string, bytes: number) =>
      confirmUpload(apiPool.db, user, { documentId: document.id, mime, bytes });
    expect(await confirm("application/zip", 10)).toBe(false);
    expect(await confirm("image/png", 20 * MIB + 1)).toBe(false);
    expect(await confirm("application/pdf", 0)).toBe(false);
    const other = await newUser();
    expect(
      await confirmUpload(apiPool.db, other, {
        documentId: document.id,
        mime: "application/pdf",
        bytes: 10,
      }),
    ).toBe(false);
    expect(await confirm("application/pdf", 10)).toBe(true);
    // Une seule fois : un document confirmé ne peut pas être réécrit.
    expect(await confirm("image/png", 10)).toBe(false);
  });

  // Le parcours entier contre le stockage S3 local (`pnpm db:up`), envoi par URL signée compris.
  const { S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  const s3Ready = Boolean(S3_ENDPOINT && S3_BUCKET && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY);

  it.skipIf(!s3Ready)("dépose, contrôle et supprime un fichier dans le vrai stockage", async () => {
    const s3 = createS3Store({
      endpoint: S3_ENDPOINT as string,
      bucket: S3_BUCKET as string,
      region: S3_REGION ?? "us-east-1",
      accessKeyId: S3_ACCESS_KEY_ID as string,
      secretAccessKey: S3_SECRET_ACCESS_KEY as string,
    });
    await s3.ensureBucket();
    app = new Hono().route("/v1/documents", documentRoutes({ auth, apiDb: apiPool.db, store: s3 }));
    const user = await newUser();

    const { document, upload } = CreateDocumentResponse.parse(await (await announce(user)).json());
    const sent = await fetch(upload.url, { method: "PUT", headers: upload.headers, body: PDF });
    expect(sent.ok).toBe(true);
    expect((await call(user, "POST", `/${document.id}/complete`)).status).toBe(200);

    // L'URL d'envoi, encore valable, ne touche plus le fichier retenu.
    await fetch(upload.url, { method: "PUT", headers: upload.headers, body: PDF.map(() => 0x41) });
    const kept = await s3.readStart(`documents/${user}/${document.id}`, 5);
    expect(new TextDecoder().decode(kept)).toBe("%PDF-");
    expect(await s3.head(`incoming/${user}/${document.id}`)).not.toBeNull();

    // Un exécutable envoyé sous un nom d'image est refusé et effacé du stockage.
    const fake = CreateDocumentResponse.parse(
      await (
        await announce(user, { filename: "photo.jpg", mime: "image/jpeg", bytes: EXE.byteLength })
      ).json(),
    );
    await fetch(fake.upload.url, { method: "PUT", headers: fake.upload.headers, body: EXE });
    expect((await call(user, "POST", `/${fake.document.id}/complete`)).status).toBe(422);
    expect(await s3.head(`documents/${user}/${fake.document.id}`)).toBeNull();
    expect(await s3.head(`incoming/${user}/${fake.document.id}`)).toBeNull();

    expect((await call(user, "DELETE", `/${document.id}`)).status).toBe(204);
    expect(await s3.head(`documents/${user}/${document.id}`)).toBeNull();
    expect(await s3.head(`incoming/${user}/${document.id}`)).toBeNull();
  });
});
