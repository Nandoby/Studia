import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, withUser, type Db } from "./client.ts";
import { enableLoginRoles } from "./roles.ts";
import { createTestDatabase, type TestDatabase } from "./testing.ts";
import {
  accounts,
  chunks,
  consents,
  creditLedger,
  documentPages,
  documents,
  EMBEDDING_DIMENSIONS,
  generations,
  guardianConsents,
  plans,
  users,
} from "./schema/index.ts";

try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

/** Message Postgres d'une requête rejetée (Drizzle l'enveloppe dans `cause`), ou null. */
async function pgError(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    const err = e as { message?: string; cause?: { message?: string } };
    return err.cause?.message ?? err.message ?? String(e);
  }
}

function first<T>(rows: T[]): T {
  const [row] = rows;
  if (row === undefined) throw new Error("Aucune ligne renvoyée");
  return row;
}

describe.skipIf(!baseUrl)("schéma et RLS sur un Postgres réel", () => {
  const alice = randomUUID();
  const bob = randomUUID();
  let testDb: TestDatabase;
  let db: Db;
  let close: () => Promise<void>;
  let aliceDoc: string;
  let alicePage: string;

  /** Crée un utilisateur jetable (rôle propriétaire). */
  async function newUser(): Promise<string> {
    const id = randomUUID();
    await db.insert(users).values({ id, email: `${id}@example.test`, ageBand: "adult" });
    return id;
  }

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    ({ db, close } = createDb(testDb.ownerUrl, { max: 2 }));

    // Données de test insérées avec le rôle propriétaire (hors RLS), comme le feraient
    // les services identity, ingestion et billing.
    await db.insert(users).values([
      { id: alice, email: "alice@example.test", ageBand: "u15", birthYear: 2013 },
      { id: bob, email: "bob@example.test", ageBand: "adult" },
    ]);
    aliceDoc = first(
      await db
        .insert(documents)
        .values({ ownerId: alice, kind: "pdf", title: "Cours de chimie" })
        .returning({ id: documents.id }),
    ).id;
    alicePage = first(
      await db
        .insert(documentPages)
        .values({ documentId: aliceDoc, pageIndex: 0, textMd: "# Les atomes" })
        .returning({ id: documentPages.id }),
    ).id;
    await db.insert(chunks).values({
      documentId: aliceDoc,
      pageId: alicePage,
      ord: 0,
      text: "Un atome est constitué d'un noyau et d'électrons.",
      embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.01),
    });
    await db.insert(plans).values({ code: "free", monthlyCredits: 50 });
    await db.insert(creditLedger).values({
      userId: alice,
      delta: 50,
      reason: "monthly_grant",
      idempotencyKey: `grant:${alice}:2026-11`,
    });
  }, 60_000);

  afterAll(async () => {
    await close?.();
    await testDb?.drop();
  });

  describe("isolation entre élèves", () => {
    it("isole les documents par propriétaire", async () => {
      const mine = await withUser(db, alice, (tx) => tx.select().from(documents));
      const theirs = await withUser(db, bob, (tx) => tx.select().from(documents));
      expect(mine.map((d) => d.id)).toEqual([aliceDoc]);
      expect(theirs).toHaveLength(0);
    });

    it("étend l'isolation aux pages et aux chunks via le document parent", async () => {
      const [bobPages, bobChunks] = await withUser(db, bob, async (tx) => [
        await tx.select().from(documentPages),
        await tx.select().from(chunks),
      ]);
      expect(bobPages).toHaveLength(0);
      expect(bobChunks).toHaveLength(0);
      const aliceChunks = await withUser(db, alice, (tx) => tx.select().from(chunks));
      expect(aliceChunks).toHaveLength(1);
    });

    it("ne renvoie rien sans utilisateur courant", async () => {
      const rows = await db.transaction(async (tx) => {
        await tx.execute(sql`set local role studia_app`);
        return tx.select().from(documents);
      });
      expect(rows).toHaveLength(0);
    });

    it("laisse chacun lire son ledger mais pas celui des autres", async () => {
      const own = await withUser(db, alice, (tx) => tx.select().from(creditLedger));
      const other = await withUser(db, bob, (tx) => tx.select().from(creditLedger));
      expect(own).toHaveLength(1);
      expect(other).toHaveLength(0);
    });

    it("expose le catalogue des plans à tout utilisateur", async () => {
      const rows = await withUser(db, bob, (tx) => tx.select().from(plans));
      expect(rows.map((p) => p.code)).toEqual(["free"]);
    });
  });

  describe("compte élève", () => {
    it("autorise la modification du nom affiché et de la langue", async () => {
      await withUser(db, alice, (tx) =>
        tx.update(users).set({ displayName: "Alice", locale: "en" }).where(eq(users.id, alice)),
      );
      const row = first(await db.select().from(users).where(eq(users.id, alice)));
      expect(row.displayName).toBe("Alice");
    });

    it("interdit de changer son rôle ou sa tranche d'âge", async () => {
      const role = await pgError(
        withUser(db, alice, (tx) =>
          tx.update(users).set({ role: "admin" }).where(eq(users.id, alice)),
        ),
      );
      const age = await pgError(
        withUser(db, alice, (tx) =>
          tx.update(users).set({ ageBand: "adult" }).where(eq(users.id, alice)),
        ),
      );
      expect(role).toMatch(/permission denied/);
      expect(age).toMatch(/permission denied/);
    });

    it("interdit de créer ou supprimer un compte en SQL", async () => {
      const ins = await pgError(
        withUser(db, alice, (tx) =>
          tx.insert(users).values({ email: "x@example.test", ageBand: "adult" }),
        ),
      );
      const del = await pgError(
        withUser(db, alice, (tx) => tx.delete(users).where(eq(users.id, alice))),
      );
      expect(ins).toMatch(/permission denied/);
      expect(del).toMatch(/permission denied/);
    });

    it("interdit à l'élève de fabriquer son consentement parental", async () => {
      const msg = await pgError(
        withUser(db, alice, (tx) =>
          tx.insert(guardianConsents).values({
            userId: alice,
            guardianEmail: "parent@example.test",
            grantedAt: new Date(),
          }),
        ),
      );
      expect(msg).toMatch(/permission denied/);
    });

    it("rend l'email unique sans tenir compte de la casse", async () => {
      const msg = await pgError(
        db.insert(users).values({ email: "ALICE@example.test", ageBand: "adult" }),
      );
      expect(msg).toMatch(/users_email_lower_unique/);
    });

    it("refuse une année de naissance invraisemblable", async () => {
      const msg = await pgError(
        db.insert(users).values({ email: "old@example.test", ageBand: "adult", birthYear: 1800 }),
      );
      expect(msg).toMatch(/users_birth_year_range/);
    });
  });

  describe("consentements", () => {
    it("permet d'ajouter un consentement mais pas de le réécrire", async () => {
      await withUser(db, alice, (tx) =>
        tx.insert(consents).values({ userId: alice, purpose: "analytics", granted: false }),
      );
      const upd = await pgError(
        db.update(consents).set({ granted: true }).where(eq(consents.userId, alice)),
      );
      expect(upd).toMatch(/append-only/);
    });

    it("refuse un consentement au nom d'un autre élève", async () => {
      const msg = await pgError(
        withUser(db, bob, (tx) =>
          tx.insert(consents).values({ userId: alice, purpose: "marketing", granted: true }),
        ),
      );
      expect(msg).toMatch(/row-level security/);
    });
  });

  describe("documents", () => {
    it("refuse de créer un document au nom d'un autre utilisateur", async () => {
      const msg = await pgError(
        withUser(db, bob, (tx) =>
          tx.insert(documents).values({ ownerId: alice, kind: "text", title: "Intrus" }),
        ),
      );
      expect(msg).toMatch(/row-level security/);
    });

    it("refuse une clé de stockage fournie par l'élève", async () => {
      const msg = await pgError(
        withUser(db, bob, (tx) =>
          tx.insert(documents).values({
            ownerId: bob,
            kind: "pdf",
            title: "Fichier d'un autre",
            storageKey: "uploads/alice/secret.pdf",
          }),
        ),
      );
      expect(msg).toMatch(/row-level security/);
    });

    it("autorise le renommage mais pas les champs serveur ni le changement de propriétaire", async () => {
      await withUser(db, alice, (tx) =>
        tx.update(documents).set({ title: "Chimie, chapitre 1" }).where(eq(documents.id, aliceDoc)),
      );
      const storage = await pgError(
        withUser(db, alice, (tx) =>
          tx.update(documents).set({ storageKey: "x" }).where(eq(documents.id, aliceDoc)),
        ),
      );
      const owner = await pgError(
        withUser(db, alice, (tx) =>
          tx.update(documents).set({ ownerId: bob }).where(eq(documents.id, aliceDoc)),
        ),
      );
      expect(storage).toMatch(/permission denied/);
      expect(owner).toMatch(/permission denied/);
    });

    it("interdit à l'élève d'écrire des pages ou des chunks", async () => {
      const msg = await pgError(
        withUser(db, alice, (tx) =>
          tx.insert(documentPages).values({ documentId: aliceDoc, pageIndex: 1 }),
        ),
      );
      expect(msg).toMatch(/permission denied/);
    });

    it("masque un document supprimé logiquement", async () => {
      const id = first(
        await db
          .insert(documents)
          .values({ ownerId: bob, kind: "text", title: "Brouillon", deletedAt: new Date() })
          .returning({ id: documents.id }),
      ).id;
      const rows = await withUser(db, bob, (tx) =>
        tx.select().from(documents).where(eq(documents.id, id)),
      );
      expect(rows).toHaveLength(0);
    });

    it("empêche un chunk de pointer vers la page d'un autre document", async () => {
      const otherDoc = first(
        await db
          .insert(documents)
          .values({ ownerId: bob, kind: "text", title: "Autre" })
          .returning({ id: documents.id }),
      ).id;
      const msg = await pgError(
        db.insert(chunks).values({ documentId: otherDoc, pageId: alicePage, ord: 0, text: "x" }),
      );
      expect(msg).toMatch(/chunks_document_page_fk/);
    });
  });

  describe("générations et ledger", () => {
    it("rend les générations en lecture seule pour l'élève", async () => {
      const msg = await pgError(
        withUser(db, alice, (tx) =>
          tx.insert(generations).values({ userId: alice, type: "notes", model: "m" }),
        ),
      );
      expect(msg).toMatch(/permission denied/);
    });

    it("interdit au rôle applicatif d'écrire dans le ledger", async () => {
      const msg = await pgError(
        withUser(db, alice, (tx) =>
          tx.insert(creditLedger).values({
            userId: alice,
            delta: 1000,
            reason: "adjustment",
            idempotencyKey: "triche",
          }),
        ),
      );
      expect(msg).toMatch(/permission denied/);
    });

    it("interdit toute modification du ledger, même au rôle propriétaire", async () => {
      const msg = await pgError(
        db.update(creditLedger).set({ delta: 9999 }).where(eq(creditLedger.userId, alice)),
      );
      expect(msg).toMatch(/append-only/);
    });

    it("interdit TRUNCATE sur le ledger", async () => {
      expect(await pgError(db.execute(sql`truncate credit_ledger`))).toMatch(/TRUNCATE interdit/);
    });

    it("rend les écritures du ledger idempotentes", async () => {
      const msg = await pgError(
        db.insert(creditLedger).values({
          userId: alice,
          delta: 50,
          reason: "monthly_grant",
          idempotencyKey: `grant:${alice}:2026-11`,
        }),
      );
      expect(msg).toMatch(/credit_ledger_idempotency_key_unique/);
    });

    it("permet de supprimer une génération déjà facturée", async () => {
      const userId = await newUser();
      const gen = first(
        await db
          .insert(generations)
          .values({ userId, type: "solution", model: "m" })
          .returning({ id: generations.id }),
      ).id;
      await db.insert(creditLedger).values({
        userId,
        delta: -3,
        reason: "reservation",
        idempotencyKey: `reserve:${gen}`,
        generationId: gen,
      });
      await db.delete(generations).where(eq(generations.id, gen));
      const entry = first(
        await db
          .select()
          .from(creditLedger)
          .where(eq(creditLedger.idempotencyKey, `reserve:${gen}`)),
      );
      expect(entry.generationId).toBeNull();
      expect(entry.delta).toBe(-3);
    });

    it("purge toutes les données d'un compte supprimé (RGPD)", async () => {
      const userId = await newUser();
      const gen = first(
        await db
          .insert(generations)
          .values({ userId, type: "quiz", model: "m" })
          .returning({ id: generations.id }),
      ).id;
      await db.insert(creditLedger).values({
        userId,
        delta: -1,
        reason: "reservation",
        idempotencyKey: `reserve:${gen}`,
        generationId: gen,
      });
      await db.insert(consents).values({ userId, purpose: "analytics", granted: true });
      await db.delete(users).where(eq(users.id, userId));
      const left = await db.select().from(creditLedger).where(eq(creditLedger.userId, userId));
      expect(left).toHaveLength(0);
    });
  });

  describe("rôle de connexion de l'API (studia_api, STU-053)", () => {
    let api: postgres.Sql;
    let apiDb: ReturnType<typeof createDb>;

    beforeAll(() => {
      api = postgres(testDb.urlAs("studia_api"), { max: 1, onnotice: () => {} });
      apiDb = createDb(testDb.urlAs("studia_api"), { max: 1 });
    });
    afterAll(async () => {
      await api?.end();
      await apiDb?.close();
    });

    it("n'a aucun droit hors withUser()", async () => {
      expect(await pgError(api`select id from documents`)).toMatch(/permission denied/);
      expect(await pgError(api`select id from users`)).toMatch(/permission denied/);
    });

    it("lit les données de l'élève via withUser()", async () => {
      const rows = await withUser(apiDb.db, alice, (tx) =>
        tx.select({ id: documents.id }).from(documents),
      );
      expect(rows.map((r) => r.id)).toEqual([aliceDoc]);
    });

    it("ne retrouve aucun privilège après un RESET ROLE injecté", async () => {
      const err = await pgError(
        api.begin(async (tx) => {
          await tx`select set_config('app.user_id', ${alice}, true)`;
          await tx`set local role studia_app`;
          await tx`reset role`;
          return tx`select id from documents`;
        }),
      );
      expect(err).toMatch(/permission denied/);
    });

    it("ne peut pas endosser le rôle propriétaire ni le rôle d'auth", async () => {
      expect(await pgError(api`set role studia_auth`)).toMatch(/permission denied/);
      expect(await pgError(api`set role studia`)).toMatch(/permission denied/);
    });

    it("n'a pas accès aux tables d'authentification, même via withUser()", async () => {
      const err = await pgError(withUser(apiDb.db, alice, (tx) => tx.select().from(accounts)));
      expect(err).toMatch(/permission denied/);
    });
  });

  describe("rôle de connexion du module identity (studia_auth)", () => {
    let auth: postgres.Sql;

    beforeAll(() => {
      auth = postgres(testDb.urlAs("studia_auth"), { max: 1, onnotice: () => {} });
    });
    afterAll(async () => {
      await auth?.end();
    });

    it("crée un compte élève sans tranche d'âge", async () => {
      const id = randomUUID();
      await auth`insert into users (id, email) values (${id}, ${`${id}@example.test`})`;
      const [row] = await auth<{ role: string; age_band: string | null }[]>`
        select role, age_band from users where id = ${id}`;
      expect(row).toEqual({ role: "student", age_band: null });
    });

    it("refuse de créer un compte enseignant/admin ou avec une tranche d'âge", async () => {
      const id = randomUUID();
      expect(
        await pgError(
          auth`insert into users (id, email, role) values (${id}, ${`${id}@x.test`}, 'admin')`,
        ),
      ).toMatch(/row-level security/);
      expect(
        await pgError(
          auth`insert into users (id, email, age_band) values (${id}, ${`${id}@x.test`}, 'adult')`,
        ),
      ).toMatch(/row-level security/);
    });

    it("ne modifie ni le rôle, ni l'âge, ni l'email, et ne supprime pas de compte", async () => {
      expect(await pgError(auth`update users set role = 'admin' where id = ${bob}`)).toMatch(
        /permission denied/,
      );
      expect(await pgError(auth`update users set age_band = 'adult' where id = ${alice}`)).toMatch(
        /permission denied/,
      );
      expect(await pgError(auth`update users set email = 'x@x.test' where id = ${bob}`)).toMatch(
        /permission denied/,
      );
      expect(await pgError(auth`delete from users where id = ${bob}`)).toMatch(/permission denied/);
    });

    it("met à jour les champs d'identité fournis par le fournisseur", async () => {
      await auth`update users set display_name = 'Bob', email_verified = true where id = ${bob}`;
      const [row] = await auth<{ display_name: string }[]>`
        select display_name from users where id = ${bob}`;
      expect(row?.display_name).toBe("Bob");
    });

    it("ne voit pas les comptes supprimés logiquement", async () => {
      const id = await newUser();
      await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, id));
      expect(await auth`select id from users where id = ${id}`).toHaveLength(0);
    });

    it("n'a aucun accès aux données d'étude ni au ledger", async () => {
      expect(await pgError(auth`select id from documents`)).toMatch(/permission denied/);
      expect(await pgError(auth`select id from credit_ledger`)).toMatch(/permission denied/);
      expect(await pgError(auth`set role studia_app`)).toMatch(/permission denied/);
    });
  });

  it("refuse d'activer les rôles de dev sur un hôte distant sans accord explicite", async () => {
    await expect(
      enableLoginRoles("postgres://studia:x@db.example.com:5432/studia", [], {}),
    ).rejects.toThrow(/hôte distant/);
  });

  it("crée l'index HNSW cosinus sur les embeddings", async () => {
    const rows = await db.execute(
      sql`select indexdef from pg_indexes where indexname = 'chunks_embedding_hnsw_idx'`,
    );
    expect(String(rows[0]?.indexdef)).toMatch(/hnsw.*vector_cosine_ops/);
  });
});
