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
    // L'offre gratuite existe déjà : elle est créée par la migration 0011.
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
      // Âge déjà déclaré : refus par le trigger users_age_guard (STU-012).
      expect(await pgError(auth`update users set age_band = 'adult' where id = ${alice}`)).toMatch(
        /âge déjà déclaré/,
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

  describe("âge et consentement parental (STU-012)", () => {
    let auth: postgres.Sql;

    beforeAll(() => {
      auth = postgres(testDb.urlAs("studia_auth"), { max: 1, onnotice: () => {} });
    });
    afterAll(async () => {
      await auth?.end();
    });

    /** Compte tout juste créé par l'authentification : âge non déclaré. */
    async function freshUser(): Promise<string> {
      const id = randomUUID();
      await db.insert(users).values({ id, email: `${id}@example.test` });
      return id;
    }

    /** Demande de consentement en attente, créée comme le ferait le service. */
    async function pendingConsent(userId: string) {
      const token = randomUUID();
      const [row] = await auth<{ id: string }[]>`
        insert into guardian_consents (user_id, guardian_email, token_hash, expires_at)
        values (${userId}, ${`tuteur-${token}@example.test`}, ${token},
                now() + interval '7 days') returning id`;
      return row?.id as string;
    }

    /** Raccourcir une demande est permis (jamais la prolonger). */
    async function expire(consentId: string) {
      await auth`update guardian_consents set expires_at = now() - interval '1 minute'
                 where id = ${consentId}`;
    }

    async function grant(consentId: string) {
      await auth`update guardian_consents set granted_at = now(), evidence_hash = 'h',
                 revoke_token_hash = ${randomUUID()}, token_hash = null where id = ${consentId}`;
    }

    function insertDocumentAs(userId: string) {
      return withUser(db, userId, (tx) =>
        tx.insert(documents).values({ ownerId: userId, kind: "pdf", title: "Cours" }),
      );
    }

    it.each([
      [2012, 1, "u15"],
      [2011, 11, "u15"],
      [2011, 10, "15_17"],
      [2008, 11, "15_17"],
      [2008, 10, "adult"],
    ] as const)("calcule la tranche d'âge (%i-%i au 2026-11-08 → %s)", async (y, m, band) => {
      const [row] = await db.execute<{ band: string }>(
        sql`select studia_age_band(${y}, ${m}, '2026-11-08T12:00:00Z') as band`,
      );
      expect(row?.band).toBe(band);
    });

    it("enregistre une déclaration d'âge cohérente, une seule fois", async () => {
      const id = await freshUser();
      await auth`update users set birth_year = 2014, birth_month = 3, age_band = 'u15'
                 where id = ${id}`;
      expect(
        await pgError(
          auth`update users set birth_year = 2000, birth_month = 1, age_band = 'adult'
               where id = ${id}`,
        ),
      ).toMatch(/âge déjà déclaré/);
    });

    it("refuse une tranche d'âge incohérente ou une naissance future", async () => {
      const id = await freshUser();
      expect(
        await pgError(
          auth`update users set birth_year = 2014, birth_month = 3, age_band = 'adult'
               where id = ${id}`,
        ),
      ).toMatch(/incohérente/);
      expect(
        await pgError(
          auth`update users set birth_year = 2099, birth_month = 1, age_band = 'u15'
               where id = ${id}`,
        ),
      ).toMatch(/incohérente/);
      expect(await pgError(auth`update users set age_band = 'adult' where id = ${id}`)).toMatch(
        /incohérente/,
      );
    });

    it("refuse que l'élève soit son propre tuteur ou qu'une demande naisse validée", async () => {
      const id = await freshUser();
      expect(
        await pgError(
          auth`insert into guardian_consents (user_id, guardian_email, token_hash, expires_at)
               values (${id}, ${`${id.toUpperCase()}@EXAMPLE.TEST`}, 'tok', now() + interval '1 day')`,
        ),
      ).toMatch(/row-level security/);
      expect(
        await pgError(
          auth`insert into guardian_consents
                 (user_id, guardian_email, token_hash, expires_at, granted_at, evidence_hash)
               values (${id}, 'tuteur@example.test', 'tok2', now() + interval '1 day', now(), 'h')`,
        ),
      ).toMatch(/row-level security/);
    });

    it("ne valide pas une demande expirée et ne réécrit pas une preuve", async () => {
      const id = await freshUser();
      const expired = await pendingConsent(id);
      await expire(expired);
      expect(await pgError(grant(expired))).toMatch(/expirée/);
      // Ressusciter le jeton en repoussant l'échéance : refusé.
      expect(
        await pgError(
          auth`update guardian_consents set expires_at = now() + interval '1 day'
               where id = ${expired}`,
        ),
      ).toMatch(/prolongée/);
      await auth`update guardian_consents set token_hash = null where id = ${expired}`;

      const ok = await pendingConsent(id);
      await grant(ok);
      expect(
        await pgError(auth`update guardian_consents set evidence_hash = 'x' where id = ${ok}`),
      ).toMatch(/preuve non modifiable/);
      await auth`update guardian_consents set revoked_at = now() where id = ${ok}`;
      expect(
        await pgError(auth`update guardian_consents set revoked_at = null where id = ${ok}`),
      ).toMatch(/retiré/);
    });

    it("retrait (STU-062) : jeton de retrait exigé et gelé, horodatage imposé par la base", async () => {
      const id = await freshUser();
      const pending = await pendingConsent(id);
      expect(
        await pgError(
          auth`update guardian_consents set granted_at = now(), evidence_hash = 'h'
               where id = ${pending}`,
        ),
      ).toMatch(/jeton de retrait absent/);
      await grant(pending);
      expect(
        await pgError(
          auth`update guardian_consents set revoke_token_hash = 'autre' where id = ${pending}`,
        ),
      ).toMatch(/preuve non modifiable/);
      // Un retrait antidaté prend l'heure de la base.
      await auth`update guardian_consents set revoked_at = now() - interval '30 days'
                 where id = ${pending}`;
      const [row] = await auth<{ late: boolean }[]>`
        select revoked_at > now() - interval '1 minute' as late from guardian_consents
        where id = ${pending}`;
      expect(row?.late).toBe(true);
    });

    it("donne l'accès complet à 15 ans d'après la date de naissance, même déclarée « u15 »", async () => {
      const id = await freshUser();
      await auth`update users set birth_year = 2014, birth_month = 3, age_band = 'u15'
                 where id = ${id}`;
      expect(await pgError(insertDocumentAs(id))).toMatch(/row-level security/);
      // Le temps passe (simulé par le propriétaire) : 16 ans aujourd'hui, tranche inchangée.
      await db
        .update(users)
        .set({ birthYear: new Date().getUTCFullYear() - 16, birthMonth: 1 })
        .where(eq(users.id, id));
      expect(await pgError(insertDocumentAs(id))).toBeNull();
    });

    it("refuse une demande pour un élève supprimé, antidatée ou trop longue", async () => {
      const gone = await freshUser();
      await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, gone));
      expect(await pgError(pendingConsent(gone))).toMatch(/row-level security/);

      const id = await freshUser();
      expect(
        await pgError(
          auth`insert into guardian_consents (user_id, guardian_email, token_hash, expires_at, requested_at)
               values (${id}, 't1@example.test', ${randomUUID()}, now() + interval '1 day',
                       now() - interval '2 days')`,
        ),
      ).toMatch(/row-level security/);
      expect(
        await pgError(
          auth`insert into guardian_consents (user_id, guardian_email, token_hash, expires_at)
               values (${id}, 't2@example.test', ${randomUUID()}, now() + interval '30 days')`,
        ),
      ).toMatch(/row-level security/);
    });

    it("n'autorise qu'une demande en attente par élève et un jeton immuable", async () => {
      const id = await freshUser();
      const first = await pendingConsent(id);
      expect(await pgError(pendingConsent(id))).toMatch(/guardian_consents_one_pending_per_user/);
      expect(
        await pgError(auth`update guardian_consents set token_hash = 'autre' where id = ${first}`),
      ).toMatch(/jeton non modifiable/);
    });

    it("interdit le dépôt de document tant que l'âge n'est pas déclaré", async () => {
      const id = await freshUser();
      expect(await pgError(insertDocumentAs(id))).toMatch(/row-level security/);
    });

    it("interdit le dépôt à un moins de 15 ans sans consentement, l'autorise après, le retire au retrait", async () => {
      const id = await freshUser();
      await auth`update users set birth_year = 2014, birth_month = 3, age_band = 'u15'
                 where id = ${id}`;
      expect(await pgError(insertDocumentAs(id))).toMatch(/row-level security/);

      const consent = await pendingConsent(id);
      expect(await pgError(insertDocumentAs(id))).toMatch(/row-level security/);
      await grant(consent);
      expect(await pgError(insertDocumentAs(id))).toBeNull();

      await auth`update guardian_consents set revoked_at = now() where id = ${consent}`;
      expect(await pgError(insertDocumentAs(id))).toMatch(/row-level security/);
    });

    it("n'expose pas l'accès complet d'un autre élève", async () => {
      const [mine] = await withUser(db, bob, (tx) =>
        tx.execute<{ ok: boolean }>(sql`select studia_current_user_has_full_access() as ok`),
      );
      expect(mine?.ok).toBe(true);
      // Sans paramètre : impossible d'interroger le statut d'un tiers.
      expect(
        await pgError(
          withUser(db, bob, (tx) =>
            tx.execute(sql`select studia_current_user_has_full_access(${alice}::uuid)`),
          ),
        ),
      ).toMatch(/does not exist/);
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
