import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, withUser, type Db } from "./client.ts";
import {
  abandonGeneration,
  claimGeneration,
  completeGeneration,
  continueGeneration,
  conversationTurns,
  documentFiguresFor,
  documentPagesFor,
  failGeneration,
  failStaleGenerations,
  GenerationStartError,
  startGeneration,
} from "./generation-lifecycle.ts";
import {
  creditLedger,
  documentFigures,
  documentPages,
  documents,
  generations,
  plans,
  subscriptions,
  users,
} from "./schema/index.ts";
import { createTestDatabase, type TestDatabase } from "./testing.ts";

try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const baseUrl = process.env.DATABASE_URL;

const FREE_CREDITS = 30;
const usage = { model: "m", inputTokens: 100, outputTokens: 40, cachedTokens: 10, costMicroEur: 7 };

describe.skipIf(!baseUrl)("cycle de vie d'une génération (STU-023)", () => {
  let testDb: TestDatabase;
  let owner: ReturnType<typeof createDb>;
  let api: ReturnType<typeof createDb>;
  let db: Db;
  let apiDb: Db;

  async function newUser(values: Partial<typeof users.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(users).values({ id, email: `${id}@example.test`, ageBand: "adult", ...values });
    return id;
  }

  const balance = async (userId: string) => {
    const [row] = await db
      .select({ total: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
      .from(creditLedger)
      .where(eq(creditLedger.userId, userId));
    return row?.total ?? 0;
  };

  const ledger = (userId: string) =>
    db
      .select({ delta: creditLedger.delta, reason: creditLedger.reason })
      .from(creditLedger)
      .where(eq(creditLedger.userId, userId))
      .orderBy(creditLedger.id);

  const generation = async (id: string) => {
    const [row] = await db.select().from(generations).where(eq(generations.id, id));
    if (!row) throw new Error("génération introuvable");
    return row;
  };

  /** Appel direct d'une fonction SQL au nom d'un élève, avec le même tri des refus que l'API. */
  const startedBy = (userId: string, run: Parameters<typeof withUser>[2]) =>
    withUser(apiDb, userId, run).catch((err: unknown) => {
      // Même correspondance que `startGeneration` : le code SQLSTATE est sur l'une des causes.
      for (let e: unknown = err, depth = 0; e && depth < 5; depth++) {
        if ((e as { code?: string }).code === "SG004")
          throw new GenerationStartError("invalid_input");
        e = (e as { cause?: unknown }).cause;
      }
      throw err;
    });

  const start = (userId: string, input = "Résous 3x + 5 = 20") =>
    startGeneration(apiDb, userId, { type: "solution", input });

  const refusal = async (p: Promise<unknown>) => {
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GenerationStartError);
    return (err as GenerationStartError).code;
  };

  /** Ramène le solde d'un élève à `credits` (rôle propriétaire, comme le ferait le billing). */
  async function setBalance(userId: string, credits: number) {
    const delta = credits - (await balance(userId));
    if (delta !== 0) {
      await db.insert(creditLedger).values({
        userId,
        delta,
        reason: "adjustment",
        idempotencyKey: `test:${randomUUID()}`,
      });
    }
  }

  beforeAll(async () => {
    testDb = await createTestDatabase(baseUrl as string);
    owner = createDb(testDb.ownerUrl, { max: 2 });
    api = createDb(testDb.urlAs("studia_api"), { max: 4 });
    db = owner.db;
    apiDb = api.db;
  }, 60_000);

  afterAll(async () => {
    await owner?.close();
    await api?.close();
    await testDb?.drop();
  });

  describe("démarrage", () => {
    it("crée la génération, accorde les crédits du mois et en réserve un", async () => {
      const user = await newUser();

      const id = await start(user);

      expect(await generation(id)).toMatchObject({
        userId: user,
        type: "solution",
        status: "queued",
        input: "Résous 3x + 5 = 20",
      });
      expect(await ledger(user)).toEqual([
        { delta: FREE_CREDITS, reason: "monthly_grant" },
        { delta: -1, reason: "reservation" },
      ]);
    });

    it("n'accorde les crédits du mois qu'une fois", async () => {
      const user = await newUser();
      const first = await start(user);
      await failGeneration(db, first, { error: "test" });
      await start(user);

      const grants = (await ledger(user)).filter((l) => l.reason === "monthly_grant");
      expect(grants).toHaveLength(1);
    });

    it("remet le solde à zéro avant d'accorder les crédits d'un nouveau mois", async () => {
      const user = await newUser();
      await setBalance(user, 12); // reste du mois précédent

      await start(user);

      expect(await ledger(user)).toEqual([
        { delta: 12, reason: "adjustment" },
        { delta: -12, reason: "expiry" },
        { delta: FREE_CREDITS, reason: "monthly_grant" },
        { delta: -1, reason: "reservation" },
      ]);
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });

    it("ne retire rien en cours de mois", async () => {
      const user = await newUser();
      await start(user);
      await start(user);

      expect((await ledger(user)).filter((l) => l.reason === "expiry")).toHaveLength(0);
      expect(await balance(user)).toBe(FREE_CREDITS - 2);
    });

    it("accorde les crédits de l'abonnement actif plutôt que ceux de l'offre gratuite", async () => {
      const user = await newUser();
      const [plus] = await db
        .insert(plans)
        .values({ code: "plus", monthlyCredits: 500 })
        .returning({ id: plans.id });
      await db
        .insert(subscriptions)
        .values({ userId: user, planId: plus?.id as string, status: "active" });

      await start(user);

      expect(await balance(user)).toBe(499);
    });

    it("refuse sans crédit, sans créer de génération", async () => {
      const user = await newUser();
      await failGeneration(db, await start(user), { error: "test" });
      await setBalance(user, 0);

      expect(await refusal(start(user))).toBe("insufficient_credits");
      expect(await balance(user)).toBe(0);
      const rows = await db.select().from(generations).where(eq(generations.userId, user));
      expect(rows).toHaveLength(1);
    });

    it("ne dépense pas deux fois le dernier crédit sous des demandes simultanées", async () => {
      const user = await newUser();
      await failGeneration(db, await start(user), { error: "test" });
      await setBalance(user, 1);

      const results = await Promise.allSettled([start(user), start(user), start(user)]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await balance(user)).toBe(0);
    });

    it("limite les générations en cours par élève", async () => {
      const user = await newUser();
      await start(user);
      await start(user);
      await start(user);

      expect(await refusal(start(user))).toBe("too_many_active");
      expect(await balance(user)).toBe(FREE_CREDITS - 3);
    });

    it("ne compte pas une génération restée bloquée depuis longtemps", async () => {
      const user = await newUser();
      const stuck = [await start(user), await start(user), await start(user)];
      for (const id of stuck) {
        await db
          .update(generations)
          .set({ createdAt: sql`now() - interval '16 minutes'` })
          .where(eq(generations.id, id));
      }

      await expect(start(user)).resolves.toEqual(expect.any(String));
    });

    it("refuse tant que l'âge n'est pas déclaré ou sans accord parental", async () => {
      const undeclared = await newUser({ ageBand: null });
      const child = await newUser({
        ageBand: "u15",
        birthYear: new Date().getUTCFullYear() - 12,
        birthMonth: 1,
      });

      expect(await refusal(start(undeclared))).toBe("access_required");
      expect(await refusal(start(child))).toBe("access_required");
      expect(await balance(child)).toBe(0);
    });

    it("refuse un énoncé vide ou trop long", async () => {
      const user = await newUser();

      expect(await refusal(start(user, "   "))).toBe("invalid_input");
      expect(await refusal(start(user, "x".repeat(4001)))).toBe("invalid_input");
    });

    it("n'agit que pour l'utilisateur courant et jamais hors withUser", async () => {
      const outside = await apiDb
        .execute(sql`select studia_start_generation('solution', 'x')`)
        .catch((e: { cause?: { message?: string } }) => e.cause?.message ?? "erreur");
      expect(outside).toMatch(/permission denied/);

      const user = await newUser();
      const other = await newUser();
      const id = await start(user);
      const seen = await withUser(apiDb, other, (tx) =>
        tx.select({ id: generations.id }).from(generations).where(eq(generations.id, id)),
      );
      expect(seen).toEqual([]);
    });
  });

  describe("abandon par l'API", () => {
    it("passe la génération en échec et rend le crédit, une seule fois", async () => {
      const user = await newUser();
      const id = await start(user);

      expect(await abandonGeneration(apiDb, user, id)).toBe(true);
      expect(await abandonGeneration(apiDb, user, id)).toBe(false);

      expect(await generation(id)).toMatchObject({ status: "failed", error: "enqueue_failed" });
      expect(await balance(user)).toBe(FREE_CREDITS);
    });

    it("ne touche ni à la génération d'un autre ni à une génération déjà prise", async () => {
      const user = await newUser();
      const other = await newUser();
      const theirs = await start(other);
      const running = await start(user);
      await claimGeneration(db, running);

      expect(await abandonGeneration(apiDb, user, theirs)).toBe(false);
      expect(await abandonGeneration(apiDb, user, running)).toBe(false);
      expect((await generation(theirs)).status).toBe("queued");
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });
  });

  describe("worker", () => {
    it("ne prend une génération qu'une fois", async () => {
      const user = await newUser();
      const id = await start(user);

      expect(await claimGeneration(db, id)).toEqual({
        id,
        userId: user,
        type: "solution",
        input: "Résous 3x + 5 = 20",
        conversationId: null,
        documentId: null,
        locale: "fr",
        examMode: false,
      });
      expect(await claimGeneration(db, id)).toBeNull();
      expect((await generation(id)).status).toBe("running");
    });

    it("ne prend pas la génération d'un compte supprimé", async () => {
      const user = await newUser();
      const id = await start(user);
      await db
        .update(users)
        .set({ deletedAt: sql`now()` })
        .where(eq(users.id, user));

      expect(await claimGeneration(db, id)).toBeNull();
    });

    it("peut clore un échec sans rembourser, quand l'élève a déjà vu des étapes", async () => {
      const user = await newUser();
      const id = await start(user);
      await claimGeneration(db, id);

      expect(await failGeneration(db, id, { error: "truncated", refund: false })).toBe(true);

      expect((await generation(id)).status).toBe("failed");
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });

    it("enregistre le résultat, les tokens et le coût ; le crédit reste dépensé", async () => {
      const user = await newUser();
      const id = await start(user);
      await claimGeneration(db, id);

      expect(await completeGeneration(db, id, { ...usage, output: { steps: [] } })).toBe(true);

      const row = await generation(id);
      expect(row).toMatchObject({ ...usage, status: "succeeded", output: { steps: [] } });
      expect(row.finishedAt).toBeInstanceOf(Date);
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });

    it("rembourse en cas d'échec, sans doublon, en gardant le coût réel", async () => {
      const user = await newUser();
      const id = await start(user);
      await claimGeneration(db, id);

      expect(await failGeneration(db, id, { error: "llm_unavailable", ...usage })).toBe(true);
      expect(await failGeneration(db, id, { error: "llm_unavailable" })).toBe(false);

      expect(await generation(id)).toMatchObject({
        status: "failed",
        error: "llm_unavailable",
        costMicroEur: 7,
      });
      expect(await ledger(user)).toEqual([
        { delta: FREE_CREDITS, reason: "monthly_grant" },
        { delta: -1, reason: "reservation" },
        { delta: 1, reason: "refund" },
      ]);
    });

    it("ne termine ni ne rembourse une génération déjà terminée", async () => {
      const user = await newUser();
      const id = await start(user);
      await claimGeneration(db, id);
      await completeGeneration(db, id, { ...usage, output: {} });

      expect(await failGeneration(db, id, { error: "tard" })).toBe(false);
      expect(await completeGeneration(db, id, { ...usage, output: {} })).toBe(false);
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });
  });

  describe("exercice guidé par le tuteur (STU-024)", () => {
    const startTutor = (userId: string, exam = false) =>
      startGeneration(apiDb, userId, { type: "tutor", input: "Résous 3x + 5 = 20", exam });
    const reply = (userId: string, conversationId: string, input = "x = 5 ?") =>
      continueGeneration(apiDb, userId, { conversationId, input });
    /** Le worker a répondu : le tour est abouti. */
    async function answer(id: string, text = "Bien vu.") {
      await claimGeneration(db, id);
      await completeGeneration(db, id, { ...usage, output: { reply: text, solved: false } });
    }
    /** Un exercice dont le premier tour a abouti. */
    async function conversation(userId: string, exam = false) {
      const id = await startTutor(userId, exam);
      await answer(id, "Par quoi commences-tu ?");
      return id;
    }

    it("le premier tour réserve un crédit et garde le mode examen", async () => {
      const user = await newUser();
      const id = await startTutor(user, true);

      expect(await generation(id)).toMatchObject({
        type: "tutor",
        examMode: true,
        conversationId: null,
      });
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });

    it("refuse le mode examen hors du tuteur, et les types non servis", async () => {
      const user = await newUser();
      const bad = (request: Parameters<typeof startGeneration>[2]) =>
        refusal(startGeneration(apiDb, user, request));

      expect(await bad({ type: "solution", input: "x", exam: true })).toBe("invalid_input");
      // Types non servis, ou combinaisons que l'API ne peut pas construire : refusées en base.
      const raw = (type: string, input: string | null, document: string | null) =>
        refusal(
          startedBy(user, (tx) =>
            tx.execute(
              sql`select studia_start_generation(${type}::generation_type, ${input}, false, ${document}::uuid)`,
            ),
          ),
        );
      expect(await raw("deck", "x", null)).toBe("invalid_input");
      expect(await raw("notes", "x", null)).toBe("invalid_input");
      expect(await raw("notes", "x", randomUUID())).toBe("invalid_input");
      expect(await raw("quiz", "x", null)).toBe("invalid_input");
      expect(await raw("quiz", "x", randomUUID())).toBe("invalid_input");
      expect(await raw("solution", "x", randomUUID())).toBe("invalid_input");
    });

    describe("à partir d'un document lu (STU-030)", () => {
      /** Document de l'élève, lu par le worker, avec son texte. */
      async function course(ownerId: string, values: Partial<typeof documents.$inferInsert> = {}) {
        const id = randomUUID();
        await db.insert(documents).values({
          id,
          ownerId,
          kind: "image",
          title: "Cours",
          mime: "image/jpeg",
          bytes: 1000,
          storageKey: `documents/${ownerId}/${id}`,
          status: "ready",
          ...values,
        });
        await db.insert(documentPages).values([
          { documentId: id, pageIndex: 1, textMd: "page deux" },
          { documentId: id, pageIndex: 0, textMd: "page une" },
        ]);
        return id;
      }
      const quiz = (userId: string, documentId: string) =>
        startGeneration(apiDb, userId, { type: "quiz", documentId });

      it("démarre un quiz sur son cours et réserve un crédit", async () => {
        const user = await newUser();
        const documentId = await course(user);

        const id = await quiz(user, documentId);

        expect(await generation(id)).toMatchObject({
          type: "quiz",
          status: "queued",
          documentId,
          input: null,
          examMode: false,
        });
        expect(await balance(user)).toBe(FREE_CREDITS - 1);
        expect(await claimGeneration(db, id)).toMatchObject({ type: "quiz", documentId });

        // La langue de l'interface devient celle du compte, et le worker la reçoit.
        const english = await startGeneration(apiDb, user, {
          type: "quiz",
          documentId,
          locale: "en",
        });
        expect(await claimGeneration(db, english)).toMatchObject({ locale: "en" });
      });

      it("refuse un document inconnu, pas encore lu, supprimé ou à quelqu'un d'autre", async () => {
        const user = await newUser();
        const other = await newUser();
        const refused = [
          randomUUID(),
          await course(user, { status: "processing" }),
          await course(user, { status: "failed" }),
          await course(user, { deletedAt: new Date() }),
          await course(other),
        ];
        for (const documentId of refused) {
          expect(await refusal(quiz(user, documentId))).toBe("document_not_ready");
        }
        // Aucun crédit réservé pour une demande refusée.
        expect(await ledger(user)).toEqual([]);
      });

      it("rend au worker le texte du cours dans l'ordre des pages, pour son propriétaire seul", async () => {
        const user = await newUser();
        const other = await newUser();
        const documentId = await course(user);
        expect(await documentPagesFor(db, documentId, user)).toEqual(["page une", "page deux"]);
        expect(await documentPagesFor(db, documentId, other)).toBeNull();
        expect(await documentPagesFor(db, randomUUID(), user)).toBeNull();

        // Une page absente garde sa place : le rang dans le tableau reste le rang de la page.
        await db.insert(documentPages).values({ documentId, pageIndex: 3, textMd: "page quatre" });
        expect(await documentPagesFor(db, documentId, user)).toEqual([
          "page une",
          "page deux",
          "",
          "page quatre",
        ]);

        // Supprimé entre la demande et le traitement : plus de texte à donner au modèle.
        await db
          .update(documents)
          .set({ deletedAt: new Date() })
          .where(eq(documents.id, documentId));
        expect(await documentPagesFor(db, documentId, user)).toBeNull();
      });

      it("donne les illustrations utiles du cours, sans les décorations (STU-101)", async () => {
        const user = await newUser();
        const other = await newUser();
        const documentId = await course(user);
        const figure = (figureIndex: number, pageIndex: number, decorative = false) => ({
          documentId,
          figureIndex,
          pageIndex,
          label: `figure ${figureIndex}`,
          decorative,
          width: 100,
          height: 80,
        });
        await db.insert(documentFigures).values([figure(3, 1), figure(1, 0), figure(2, 0, true)]);
        expect(await documentFiguresFor(db, documentId, user)).toEqual([
          { index: 1, page: 0, label: "figure 1" },
          { index: 3, page: 1, label: "figure 3" },
        ]);
        expect(await documentFiguresFor(db, documentId, other)).toEqual([]);

        await db
          .update(documents)
          .set({ deletedAt: new Date() })
          .where(eq(documents.id, documentId));
        expect(await documentFiguresFor(db, documentId, user)).toEqual([]);
      });

      it("démarre une fiche de révision sur son cours, aux mêmes conditions (STU-027)", async () => {
        const user = await newUser();
        const other = await newUser();
        const documentId = await course(user);
        const notes = (userId: string, id: string) =>
          startGeneration(apiDb, userId, { type: "notes", documentId: id });

        const id = await notes(user, documentId);
        expect(await generation(id)).toMatchObject({
          type: "notes",
          status: "queued",
          documentId,
          input: null,
        });
        expect(await balance(user)).toBe(FREE_CREDITS - 1);
        expect(await claimGeneration(db, id)).toMatchObject({ type: "notes", documentId });

        for (const refused of [await course(user, { status: "processing" }), await course(other)]) {
          expect(await refusal(notes(user, refused))).toBe("document_not_ready");
        }
        expect(await balance(user)).toBe(FREE_CREDITS - 1);
      });

      it("garde le quiz si le cours est supprimé ensuite", async () => {
        const user = await newUser();
        const documentId = await course(user);
        const id = await quiz(user, documentId);
        await db.delete(documents).where(eq(documents.id, documentId));
        expect(await generation(id)).toMatchObject({ type: "quiz", documentId: null });
      });
    });

    it("un message suivant ne coûte rien et hérite du mode examen", async () => {
      const user = await newUser();
      const root = await conversation(user, true);

      const id = await reply(user, root);

      expect(await generation(id)).toMatchObject({
        type: "tutor",
        status: "queued",
        input: "x = 5 ?",
        conversationId: root,
        examMode: true,
      });
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });

    it("refuse de poursuivre l'exercice d'un autre, un inconnu ou une solution", async () => {
      const owner = await newUser();
      const other = await newUser();
      const root = await conversation(owner);
      const solution = await start(owner);
      await answer(solution);

      expect(await refusal(reply(other, root))).toBe("conversation_not_found");
      expect(await refusal(reply(owner, randomUUID()))).toBe("conversation_not_found");
      expect(await refusal(reply(owner, solution))).toBe("conversation_not_found");
    });

    it("refuse tant que le premier tour n'a pas abouti, ou s'il a échoué", async () => {
      const user = await newUser();
      const pending = await startTutor(user);
      expect(await refusal(reply(user, pending))).toBe("conversation_not_found");

      await failGeneration(db, pending, { error: "test" });
      expect(await refusal(reply(user, pending))).toBe("conversation_not_found");
    });

    it("refuse de rattacher un message à un autre message", async () => {
      const user = await newUser();
      const root = await conversation(user);
      const second = await reply(user, root);
      await answer(second);

      expect(await refusal(reply(user, second))).toBe("conversation_not_found");
    });

    it("n'accepte qu'un message à la fois, même envoyés ensemble", async () => {
      const user = await newUser();
      const root = await conversation(user);

      const results = await Promise.allSettled([reply(user, root), reply(user, root)]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await refusal(reply(user, root))).toBe("too_many_active");
    });

    it("s'arrête à 20 messages ; un message dont la réponse a échoué ne compte pas", async () => {
      const user = await newUser();
      const root = await conversation(user);
      for (let i = 0; i < 19; i++) await answer(await reply(user, root));
      const failed = await reply(user, root);
      await failGeneration(db, failed, { error: "test" });

      await answer(await reply(user, root));

      expect(await refusal(reply(user, root))).toBe("conversation_full");
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });

    it("borne aussi les tentatives en échec : pas d'appels au modèle sans fin", async () => {
      const user = await newUser();
      const root = await conversation(user);
      for (let i = 0; i < 30; i++) {
        await failGeneration(db, await reply(user, root), { error: "test" });
      }

      expect(await refusal(reply(user, root))).toBe("conversation_full");
    });

    it("refuse un message vide ou trop long, et sans accès complet", async () => {
      const user = await newUser();
      const root = await conversation(user);

      expect(await refusal(reply(user, root, "   "))).toBe("invalid_input");
      expect(await refusal(reply(user, root, "x".repeat(2001)))).toBe("invalid_input");

      await db.update(users).set({ ageBand: null }).where(eq(users.id, user));
      expect(await refusal(reply(user, root))).toBe("access_required");
    });

    it("un message en échec ne rend aucun crédit (il n'en a pas coûté)", async () => {
      const user = await newUser();
      const root = await conversation(user);
      const id = await reply(user, root);

      await failGeneration(db, id, { error: "test" });

      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });

    it("rend au worker les tours aboutis, dans l'ordre, sans les échecs", async () => {
      const user = await newUser();
      const root = await conversation(user);
      const failed = await reply(user, root, "raté");
      await failGeneration(db, failed, { error: "test" });
      await answer(await reply(user, root, "3x = 15"), "Oui. Et ensuite ?");
      const current = await reply(user, root, "x = 5");

      expect(await conversationTurns(db, root)).toEqual([
        {
          input: "Résous 3x + 5 = 20",
          output: { reply: "Par quoi commences-tu ?", solved: false },
        },
        { input: "3x = 15", output: { reply: "Oui. Et ensuite ?", solved: false } },
      ]);
      expect(await claimGeneration(db, current)).toMatchObject({
        conversationId: root,
        examMode: false,
        input: "x = 5",
      });
    });

    it("supprime les messages avec le premier tour", async () => {
      const user = await newUser();
      const root = await conversation(user);
      const id = await reply(user, root);

      await db.delete(generations).where(eq(generations.id, root));

      expect(await db.select().from(generations).where(eq(generations.id, id))).toHaveLength(0);
    });
  });

  describe("balai des générations bloquées (STU-086)", () => {
    const age = (id: string, minutes: number) =>
      db
        .update(generations)
        .set({ createdAt: sql`now() - make_interval(mins => ${minutes})` })
        .where(eq(generations.id, id));

    it("clôt et rembourse ce qui est bloqué depuis trop longtemps, et seulement cela", async () => {
      const user = await newUser();
      const queued = await start(user);
      const running = await start(user);
      await claimGeneration(db, running);
      const recent = await start(user);
      await age(queued, 20);
      await age(running, 20);

      const failed = await failStaleGenerations(db);

      expect(failed).toEqual(expect.arrayContaining([queued, running]));
      expect(failed).not.toContain(recent);
      expect(await generation(queued)).toMatchObject({ status: "failed", error: "timeout" });
      expect((await generation(recent)).status).toBe("queued");
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });

    it("ne touche pas une génération terminée, et ne rembourse pas deux fois", async () => {
      const user = await newUser();
      const done = await start(user);
      await claimGeneration(db, done);
      await completeGeneration(db, done, { ...usage, output: {} });
      const stuck = await start(user);
      await age(done, 20);
      await age(stuck, 20);

      await failStaleGenerations(db);
      await failStaleGenerations(db);

      expect((await generation(done)).status).toBe("succeeded");
      expect(await balance(user)).toBe(FREE_CREDITS - 1);
    });
  });

  describe("lecture par l'élève, colonne par colonne (STU-086)", () => {
    it("lit ses générations sans les traces de modération ni les coûts", async () => {
      const user = await newUser();
      const id = await start(user);
      await claimGeneration(db, id);
      await failGeneration(db, id, { error: "distress", moderationFlags: ["distress"] });

      const visible = await withUser(apiDb, user, (tx) =>
        tx
          .select({ id: generations.id, status: generations.status, error: generations.error })
          .from(generations)
          .where(eq(generations.id, id)),
      );
      expect(visible).toEqual([{ id, status: "failed", error: "distress" }]);

      for (const column of ["moderation_flags", "cost_micro_eur", "model", "input_tokens"]) {
        const read = withUser(apiDb, user, (tx) =>
          tx.execute(sql`select ${sql.identifier(column)} from generations where id = ${id}`),
        );
        await expect(read, column).rejects.toThrow();
      }
    });
  });
});
