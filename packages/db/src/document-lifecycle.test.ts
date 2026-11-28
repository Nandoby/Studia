import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, withUser, type Db } from "./client.ts";
import {
  claimDocumentIngest,
  completeDocumentIngest,
  figureKey,
  failDocumentIngest,
  replaceDocumentFile,
  sweepDocumentIngests,
} from "./document-lifecycle.ts";
import { documentFigures, documentPages, documents, users } from "./schema/index.ts";
import { createTestDatabase, type TestDatabase } from "./testing.ts";

try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("lecture d'un document par le worker (STU-018)", () => {
  let testDb: TestDatabase;
  let owner: ReturnType<typeof createDb>;
  let api: ReturnType<typeof createDb>;
  let db: Db;
  let apiDb: Db;
  let alice: string;
  let bob: string;

  async function newUser(): Promise<string> {
    const id = randomUUID();
    await db.insert(users).values({ id, email: `${id}@example.test`, ageBand: "adult" });
    return id;
  }

  /** Document reçu et contrôlé, tel que le laisse `studia_confirm_upload`. */
  async function received(values: Partial<typeof documents.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(documents).values({
      id,
      ownerId: alice,
      kind: "image",
      title: "Cours",
      mime: "image/jpeg",
      bytes: 1000,
      storageKey: `documents/${alice}/${id}`,
      ...values,
    });
    return id;
  }

  const row = async (id: string) =>
    (await db.select().from(documents).where(eq(documents.id, id)))[0];
  const pagesOf = (id: string) =>
    db
      .select({ pageIndex: documentPages.pageIndex, textMd: documentPages.textMd })
      .from(documentPages)
      .where(eq(documentPages.documentId, id))
      .orderBy(documentPages.pageIndex);

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 2 });
    api = createDb(testDb.urlAs("studia_api"), { max: 2 });
    db = owner.db;
    apiDb = api.db;
    alice = await newUser();
    bob = await newUser();
  }, 60_000);

  afterAll(async () => {
    await owner?.close();
    await api?.close();
    await testDb?.drop();
  });

  /** Prise en charge par le worker ; rend le jeton de cet essai. */
  async function claim(id: string): Promise<string> {
    const claimed = await claimDocumentIngest(db, id);
    if (!claimed) throw new Error("document non pris en charge");
    return claimed.attempt;
  }
  const text = { pages: ["texte"], model: "m", costMicroEur: 1 };

  it("prend en charge un document reçu, une reprise comprise", async () => {
    const id = await received();
    const claimed = await claimDocumentIngest(db, id);
    expect(claimed).toEqual({
      id,
      ownerId: alice,
      kind: "image",
      mime: "image/jpeg",
      storageKey: `documents/${alice}/${id}`,
      attempt: expect.stringMatching(/^\d{4}-\d{2}-\d{2} /),
    });
    expect((await row(id))?.status).toBe("processing");
    // Nouvel essai du même travail après une panne passagère.
    expect(await claimDocumentIngest(db, id)).not.toBeNull();
  });

  it("ne prend pas un document jamais reçu, supprimé, déjà lu ou en échec", async () => {
    const pending = await received({ storageKey: null });
    const deleted = await received({ deletedAt: new Date() });
    const ready = await received({ status: "ready" });
    const failed = await received({ status: "failed" });
    for (const id of [pending, deleted, ready, failed, randomUUID()]) {
      expect(await claimDocumentIngest(db, id)).toBeNull();
    }
  });

  it("enregistre les pages et rend le document prêt, visible de son seul propriétaire", async () => {
    const id = await received();
    const attempt = await claim(id);
    const result = { attempt, pages: ["# Page 1", "Page 2 : $x^2$"], model: "m", costMicroEur: 42 };
    expect(await completeDocumentIngest(db, id, result)).toBe(true);

    expect(await row(id)).toMatchObject({
      status: "ready",
      error: null,
      pageCount: 2,
      ingestModel: "m",
      ingestCostMicroEur: 42,
      ingestStartedAt: null,
    });
    expect(await pagesOf(id)).toEqual([
      { pageIndex: 0, textMd: "# Page 1" },
      { pageIndex: 1, textMd: "Page 2 : $x^2$" },
    ]);

    const seenBy = (userId: string) =>
      withUser(apiDb, userId, (tx) =>
        tx.select().from(documentPages).where(eq(documentPages.documentId, id)),
      );
    expect(await seenBy(alice)).toHaveLength(2);
    expect(await seenBy(bob)).toHaveLength(0);
  });

  it("n'écrit rien si le document a été supprimé pendant la lecture", async () => {
    const gone = await received();
    const goneAttempt = await claim(gone);
    await db.delete(documents).where(eq(documents.id, gone));
    expect(await completeDocumentIngest(db, gone, { ...text, attempt: goneAttempt })).toBe(false);
    expect(await pagesOf(gone)).toEqual([]);

    // Suppression logique (purge, rétention) : même refus, aucun texte écrit.
    const hidden = await received();
    const attempt = await claim(hidden);
    await db.update(documents).set({ deletedAt: new Date() }).where(eq(documents.id, hidden));
    expect(await completeDocumentIngest(db, hidden, { ...text, attempt })).toBe(false);
    expect(await failDocumentIngest(db, hidden, { attempt, error: "unreadable" })).toBe(false);
    expect(await pagesOf(hidden)).toEqual([]);
    expect((await row(hidden))?.status).toBe("processing");
  });

  it("remplace le fichier sous verrou et note le type et la taille de la copie (STU-094)", async () => {
    const id = await received({ mime: "image/png", bytes: 5000 });
    const first = await claim(id);
    const file = { mime: "image/jpeg", bytes: 1200 };
    let writes = 0;
    const write = async () => void writes++;
    expect(await replaceDocumentFile(db, id, { ...file, attempt: first }, write)).toBe("replaced");
    expect(writes).toBe(1);
    expect(await row(id)).toMatchObject({ ...file, status: "processing" });

    // L'écriture échoue : rien n'est enregistré, l'erreur remonte.
    const again = { attempt: first, mime: "image/webp", bytes: 1 };
    const broken = async () => {
      throw new Error("stockage en panne");
    };
    await expect(replaceDocumentFile(db, id, again, broken)).rejects.toThrow("stockage");
    expect((await row(id))?.mime).toBe("image/jpeg");

    // Repris par une autre lecture : l'ancien preneur n'écrit rien.
    const second = await claim(id);
    expect(await replaceDocumentFile(db, id, again, write)).toBe("stale");
    expect(writes).toBe(1);

    // Supprimé : rien n'est écrit, la copie ne peut pas survivre au document.
    await db.delete(documents).where(eq(documents.id, id));
    expect(await replaceDocumentFile(db, id, { ...file, attempt: second }, write)).toBe("gone");
    const hidden = await received();
    const attempt = await claim(hidden);
    await db.update(documents).set({ deletedAt: new Date() }).where(eq(documents.id, hidden));
    expect(await replaceDocumentFile(db, hidden, { ...file, attempt }, write)).toBe("gone");
    expect(writes).toBe(1);
  });

  it("une suppression attend la fin de l'écriture de la copie (STU-094)", async () => {
    const id = await received();
    const attempt = await claim(id);
    let release!: () => void;
    const writing = new Promise<void>((resolve) => (release = resolve));
    const events: string[] = [];
    const replacing = replaceDocumentFile(
      db,
      id,
      { attempt, mime: "image/jpeg", bytes: 10 },
      async () => {
        events.push("écriture");
        await writing;
      },
    );
    await vi.waitFor(() => expect(events).toEqual(["écriture"]));
    const deleting = withUser(apiDb, alice, (tx) =>
      tx.delete(documents).where(eq(documents.id, id)),
    ).then(() => events.push("ligne supprimée"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(events).toEqual(["écriture"]);
    release();
    expect(await replacing).toBe("replaced");
    await deleting;
    expect(events).toEqual(["écriture", "ligne supprimée"]);
  });

  it("enregistre les illustrations avec le texte, objets écrits sous verrou (STU-101)", async () => {
    const id = await received();
    const attempt = await claim(id);
    const figure = (figureIndex: number) => ({
      figureIndex,
      pageIndex: 0,
      label: `Figure ${figureIndex}`,
      decorative: figureIndex === 2,
      width: 300,
      height: 200,
    });
    let written = 0;
    const result = { ...text, attempt, figures: [figure(1), figure(2)] };
    expect(await completeDocumentIngest(db, id, result, async () => void written++)).toBe(true);
    expect(written).toBe(1);
    const rows = await db
      .select()
      .from(documentFigures)
      .where(eq(documentFigures.documentId, id))
      .orderBy(documentFigures.figureIndex);
    expect(rows.map((r) => [r.figureIndex, r.decorative])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(figureKey(alice, id, 2)).toBe(`documents/${alice}/${id}/figures/2`);

    // Visibles du seul propriétaire, effacées avec le document.
    const seenBy = (userId: string) =>
      withUser(apiDb, userId, (tx) =>
        tx.select().from(documentFigures).where(eq(documentFigures.documentId, id)),
      );
    expect(await seenBy(alice)).toHaveLength(2);
    expect(await seenBy(bob)).toHaveLength(0);
    await db.delete(documents).where(eq(documents.id, id));
    expect(
      await db.select().from(documentFigures).where(eq(documentFigures.documentId, id)),
    ).toEqual([]);
  });

  it("n'écrit ni objet ni ligne d'illustration si l'écriture échoue ou si la lecture n'est plus sienne", async () => {
    const id = await received();
    const attempt = await claim(id);
    const figures = [
      { figureIndex: 1, pageIndex: 0, label: "x", decorative: false, width: 1, height: 1 },
    ];
    const broken = async () => {
      throw new Error("stockage en panne");
    };
    await expect(
      completeDocumentIngest(db, id, { ...text, attempt, figures }, broken),
    ).rejects.toThrow("stockage");
    expect((await row(id))?.status).toBe("processing");
    expect(await pagesOf(id)).toEqual([]);

    await claim(id);
    let written = 0;
    expect(
      await completeDocumentIngest(
        db,
        id,
        { ...text, attempt, figures },
        async () => void written++,
      ),
    ).toBe(false);
    expect(written).toBe(0);
  });

  it("l'élève ne peut pas écrire d'illustration", async () => {
    const id = await received();
    const error = await withUser(apiDb, alice, (tx) =>
      tx.insert(documentFigures).values({
        documentId: id,
        figureIndex: 1,
        pageIndex: 0,
        label: "x",
        width: 1,
        height: 1,
      }),
    ).catch((e: unknown) => String((e as { cause?: unknown }).cause ?? e));
    expect(String(error)).toMatch(/permission denied/);
  });

  it("n'enregistre pas deux fois la même lecture", async () => {
    const id = await received();
    const attempt = await claim(id);
    expect(await completeDocumentIngest(db, id, { ...text, attempt })).toBe(true);
    expect(await completeDocumentIngest(db, id, { ...text, attempt, pages: ["autre"] })).toBe(
      false,
    );
    expect(await pagesOf(id)).toEqual([{ pageIndex: 0, textMd: "texte" }]);
  });

  it("note l'échec avec son motif et le coût déjà engagé", async () => {
    const id = await received();
    const attempt = await claim(id);
    const failure = { attempt, error: "unreadable", model: "m", costMicroEur: 9 } as const;
    expect(await failDocumentIngest(db, id, failure)).toBe(true);
    expect(await row(id)).toMatchObject({
      status: "failed",
      error: "unreadable",
      ingestModel: "m",
      ingestCostMicroEur: 9,
    });
    // Un document clos ne change plus : ni nouvel échec, ni texte enregistré après coup.
    expect(await failDocumentIngest(db, id, { attempt, error: "unavailable" })).toBe(false);
    expect(await completeDocumentIngest(db, id, { ...text, attempt })).toBe(false);
    expect((await row(id))?.error).toBe("unreadable");
  });

  it("seul le dernier preneur d'un document peut conclure", async () => {
    const id = await received();
    const first = await claim(id);
    const second = await claim(id);
    expect(second).not.toBe(first);

    expect(await failDocumentIngest(db, id, { attempt: first, error: "unavailable" })).toBe(false);
    expect(await completeDocumentIngest(db, id, { ...text, attempt: first })).toBe(false);
    expect((await row(id))?.status).toBe("processing");

    const result = { ...text, attempt: second, pages: ["second"] };
    expect(await completeDocumentIngest(db, id, result)).toBe(true);
    expect(await pagesOf(id)).toEqual([{ pageIndex: 0, textMd: "second" }]);
  });

  it("annule tout si l'enregistrement des pages échoue", async () => {
    const id = await received();
    const attempt = await claim(id);
    // Octet nul : refusé par Postgres dans une colonne texte.
    const broken = { ...text, attempt, pages: ["ok", "nul\u0000"] };
    await expect(completeDocumentIngest(db, id, broken)).rejects.toThrow();
    expect((await row(id))?.status).toBe("processing");
    expect(await pagesOf(id)).toEqual([]);
  });

  it("l'élève ne peut écrire ni le statut, ni le coût, ni les pages", async () => {
    const id = await received();
    const denied = (run: (tx: Parameters<Parameters<typeof withUser>[2]>[0]) => Promise<unknown>) =>
      withUser(apiDb, alice, run).then(
        () => "accepté",
        () => "refusé",
      );
    expect(
      await denied((tx) =>
        tx.update(documents).set({ status: "ready" }).where(eq(documents.id, id)),
      ),
    ).toBe("refusé");
    expect(
      await denied((tx) =>
        tx.update(documents).set({ ingestCostMicroEur: 0 }).where(eq(documents.id, id)),
      ),
    ).toBe("refusé");
    expect(
      await denied((tx) =>
        tx.insert(documentPages).values({ documentId: id, pageIndex: 0, textMd: "faux" }),
      ),
    ).toBe("refusé");
    expect(
      await denied((tx) =>
        tx.insert(documents).values({
          ownerId: alice,
          kind: "image",
          title: "x",
          ingestModel: "m",
        }),
      ),
    ).toBe("refusé");
  });

  it("balai : clôt les lectures bloquées et signale les photos jamais mises en file", async () => {
    const age = (id: string, minutes: number) =>
      db
        .update(documents)
        .set({ ingestStartedAt: new Date(Date.now() - minutes * 60_000) })
        .where(eq(documents.id, id));
    const stuck = await received();
    await claim(stuck);
    await age(stuck, 16);
    const [stuckRow] = await db.execute<{ attempt: string }>(
      sql`select ingest_started_at::text as attempt from documents where id = ${stuck}`,
    );
    const running = await received();
    await claim(running);
    await age(running, 14);
    const old = { createdAt: new Date(Date.now() - 3 * 60_000) };
    const waiting = await received(old);
    const recent = await received();
    const pdf = await received({ ...old, kind: "pdf", mime: "application/pdf" });
    const unconfirmed = await received({ ...old, storageKey: null });

    const swept = await sweepDocumentIngests(db);

    expect(swept.failed).toBeGreaterThanOrEqual(1);
    expect(await row(stuck)).toMatchObject({ status: "failed", error: "unavailable" });
    // Le worker qui finit après le passage du balai ne peut plus rien écrire.
    const late = { ...text, attempt: stuckRow?.attempt ?? "" };
    expect(await completeDocumentIngest(db, stuck, late)).toBe(false);
    expect((await row(running))?.status).toBe("processing");
    expect(swept.waiting).toContain(waiting);
    for (const id of [recent, pdf, unconfirmed, running]) expect(swept.waiting).not.toContain(id);
  });
});
