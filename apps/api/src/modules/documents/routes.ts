import {
  and,
  confirmUpload,
  desc,
  documentFigures,
  documentKey,
  documentPages,
  figureKey,
  documents,
  eq,
  incomingKey,
  MAX_FIGURES,
  sql,
  withUser,
  type Db,
} from "@studia/db";
import {
  CreateDocumentRequest,
  CreateDocumentResponse,
  DOCUMENT_TITLE_MAX,
  DocumentList,
  DocumentFigures,
  DocumentPages,
  DocumentReadingError,
  DocumentSummary,
  UPLOAD_TYPES,
} from "@studia/schemas";
import { SNIFF_BYTES, sniffMime, StorageError, type ObjectStore } from "@studia/storage";
import { Hono, type Context } from "hono";
import type { AuthService } from "../identity/auth.ts";
import { requireSession, type AuthedEnv } from "../identity/session.ts";

export interface DocumentDeps {
  auth: AuthService;
  /** Connexion studia_api : tout passe par `withUser`, donc par la RLS de l'élève. */
  apiDb: Db;
  /** Stockage des fichiers ; absent si non configuré (les routes répondent alors 503). */
  store?: ObjectStore | undefined;
  /** File des lectures (STU-018) ; absente dans certains tests : le balai du worker rattrape. */
  ingest?: { enqueue(documentId: string): Promise<void> } | undefined;
  rateLimit?: (key: string, rule: { windowMs: number; max: number }) => Promise<boolean>;
}

/** Durée de validité de l'URL d'envoi : assez pour un PDF de 100 Mo sur une connexion lente. */
const UPLOAD_TTL_S = 15 * 60;
/** Dépôts annoncés et pas encore confirmés, par élève, sur la dernière heure. */
const MAX_PENDING = 10;
const LIST_SIZE = 50;
/** Pages rendues d'un coup : la limite de pages d'un PDF (ADR-0011). */
const MAX_PAGES = 300;
const RATE_RULES = {
  create: [
    { windowMs: 60_000, max: 20 },
    { windowMs: 3_600_000, max: 100 },
  ],
  // Chaque photo reçue est lue par le modèle, sans crédit (ADR-0012) : plafond par jour.
  createImage: [{ windowMs: 86_400_000, max: 60 }],
  // Chaque contrôle interroge le stockage : borné lui aussi.
  complete: [{ windowMs: 60_000, max: 60 }],
  // Photo du cours (STU-098) : chaque lecture passe en mémoire par l'API (20 Mo au plus).
  file: [{ windowMs: 60_000, max: 30 }],
  // Illustrations (STU-101) : petites, mais une fiche peut en montrer une douzaine.
  figure: [{ windowMs: 60_000, max: 120 }],
} as const;

/** Une illustration découpée fait au plus 1200 px de côté en JPEG : bien moins que ça. */
const FIGURE_MAX_BYTES = 4 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUMNS = {
  id: documents.id,
  kind: documents.kind,
  title: documents.title,
  mime: documents.mime,
  bytes: documents.bytes,
  storageKey: documents.storageKey,
  status: documents.status,
  error: documents.error,
  createdAt: documents.createdAt,
};
interface Row {
  id: string;
  kind: string;
  title: string;
  mime: string | null;
  bytes: number | null;
  storageKey: string | null;
  status: "uploaded" | "processing" | "ready" | "failed";
  error: string | null;
  createdAt: Date;
}

/** Les PDF sont reçus mais pas encore lus (ticket à part) : jamais mis en file. */
const readable = (row: Pick<Row, "kind">) => row.kind === "image";

function readingOf(row: Row) {
  if (row.status === "ready") return "ready" as const;
  if (row.status === "failed") return "failed" as const;
  return readable(row) || row.status === "processing"
    ? ("pending" as const)
    : ("unsupported" as const);
}

/** Ce que voit le navigateur : jamais la clé de stockage. */
const summary = (row: Row) =>
  DocumentSummary.parse({
    id: row.id,
    kind: row.kind,
    title: row.title,
    mime: row.mime,
    bytes: row.bytes ?? 0,
    received: row.storageKey !== null,
    reading: readingOf(row),
    // Code connu seulement : jamais un texte libre venu de la base.
    readingError:
      row.status === "failed"
        ? (DocumentReadingError.safeParse(row.error).data ?? "unavailable")
        : null,
    createdAt: row.createdAt.toISOString(),
  });

/** Titre tiré du nom du fichier : sans extension ni caractère de contrôle. */
function titleOf(filename: string): string {
  const clean = filename.replace(/\p{Cc}/gu, "").trim();
  const base = clean.replace(/\.[^.]{1,8}$/, "").trim();
  return (base || clean || "document").slice(0, DOCUMENT_TITLE_MAX);
}

/**
 * Dépôt de fichiers (STU-016, ADR-0011) en trois temps : l'élève annonce le fichier
 * (`POST /`), son navigateur l'envoie directement au stockage par une URL signée, puis il
 * demande le contrôle (`POST /:id/complete`). Rien n'est utilisable avant ce contrôle.
 */
export function documentRoutes(deps: DocumentDeps) {
  const routes = new Hono<AuthedEnv>();
  routes.use(requireSession(deps.auth));
  routes.use(async (c, next) => {
    if (!deps.store) return c.json({ error: "storage_unavailable" }, 503);
    return next();
  });
  // Panne du stockage : réponse claire, sans détail (les clés contiennent l'identifiant).
  routes.onError((err, c) => {
    if (err instanceof StorageError) return c.json({ error: "storage_unavailable" }, 503);
    throw err;
  });
  const store = () => deps.store as ObjectStore;

  async function tooFast(c: Context<AuthedEnv>, kind: keyof typeof RATE_RULES) {
    if (!deps.rateLimit) return false;
    for (const rule of RATE_RULES[kind]) {
      const key = `document:${kind}:${rule.windowMs}:${c.get("userId")}`;
      if (!(await deps.rateLimit(key, rule))) return true;
    }
    return false;
  }

  const find = (userId: string, id: string) =>
    withUser(deps.apiDb, userId, (tx) =>
      tx.select(COLUMNS).from(documents).where(eq(documents.id, id)),
    ).then((rows) => rows[0]);

  /**
   * Fichier refusé ou supprimé : ni objet ni ligne ne restent. Le fichier d'abord (stockage en
   * panne : la ligne reste, on peut recommencer), puis la ligne, puis le fichier une seconde
   * fois : le worker n'écrit sa copie nettoyée que la ligne verrouillée (STU-094), donc une
   * copie écrite pendant la suppression l'a été avant que la ligne disparaisse.
   */
  async function discard(userId: string, id: string, kind?: string) {
    // Seule une photo a des illustrations (STU-101) : inutile d'effacer leurs rangs pour un PDF.
    const figures = kind === undefined || kind === "image";
    await store().delete(incomingKey(userId, id));
    await deleteFiles(userId, id, figures);
    await withUser(deps.apiDb, userId, (tx) => tx.delete(documents).where(eq(documents.id, id)));
    await deleteFiles(userId, id, figures);
  }
  /**
   * Le fichier du document et ses illustrations (STU-101). Leurs rangs ne sont pas relus : une
   * illustration écrite pendant la suppression n'est pas encore en base. Tous les rangs possibles
   * sont effacés ; un objet absent ne fait pas d'erreur.
   */
  async function deleteFiles(userId: string, id: string, figures: boolean) {
    await store().delete(documentKey(userId, id));
    if (!figures) return;
    const ranks = Array.from({ length: MAX_FIGURES }, (_, i) => i + 1);
    await Promise.all(ranks.map((n) => store().delete(figureKey(userId, id, n))));
  }

  // POST /v1/documents — annonce d'un fichier ; répond avec l'URL d'envoi.
  routes.post("/", async (c) => {
    if (await tooFast(c, "create")) return c.json({ error: "rate_limited" }, 429);
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = CreateDocumentRequest.safeParse(body);
    if (!parsed.success) {
      const tooLarge = parsed.error.issues.some((issue) => issue.message === "too_large");
      return c.json({ error: tooLarge ? "too_large" : "invalid_input" }, tooLarge ? 413 : 422);
    }
    const file = parsed.data;
    const userId = c.get("userId");
    if (UPLOAD_TYPES[file.mime].kind === "image" && (await tooFast(c, "createImage"))) {
      return c.json({ error: "rate_limited" }, 429);
    }

    const created = await withUser(deps.apiDb, userId, async (tx) => {
      // Même fonction que la policy d'insertion : un refus lisible plutôt qu'une erreur de RLS.
      const [state] = await tx.execute<{ full: boolean; pending: number }>(sql`
        select studia_current_user_has_full_access() as full,
               (select count(*)::int from ${documents}
                 where ${documents.storageKey} is null
                   and ${documents.createdAt} > now() - interval '1 hour') as pending`);
      if (!state?.full) return "access_required" as const;
      if (state.pending >= MAX_PENDING) return "too_many_pending" as const;
      const [row] = await tx
        .insert(documents)
        .values({
          ownerId: userId,
          kind: UPLOAD_TYPES[file.mime].kind,
          title: titleOf(file.filename),
          mime: file.mime,
          bytes: file.bytes,
        })
        .returning(COLUMNS);
      return row as Row;
    });
    if (created === "access_required") return c.json({ error: created }, 403);
    if (created === "too_many_pending") return c.json({ error: created }, 429);

    const upload = await store().presignPut(incomingKey(userId, created.id), {
      mime: file.mime,
      bytes: file.bytes,
      expiresS: UPLOAD_TTL_S,
    });
    const response = CreateDocumentResponse.parse({
      document: summary(created),
      upload: { ...upload, expiresAt: new Date(Date.now() + UPLOAD_TTL_S * 1000).toISOString() },
    });
    c.header("cache-control", "no-store");
    return c.json(response, 201);
  });

  /**
   * POST /v1/documents/:id/complete — le navigateur a fini l'envoi : contrôle du fichier reçu.
   * Le fichier est d'abord copié hors de la zone d'arrivée, puis contrôlé à sa place définitive :
   * l'URL d'envoi, encore valable quelques minutes, ne permet pas de le remplacer après coup.
   */
  routes.post("/:id/complete", async (c) => {
    if (await tooFast(c, "complete")) return c.json({ error: "rate_limited" }, 429);
    const userId = c.get("userId");
    // Même réponse pour « inconnu » et « à quelqu'un d'autre » : on ne révèle pas l'existence.
    if (!UUID.test(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    const requested = c.req.param("id").toLowerCase();

    // Un seul contrôle à la fois par document : sans ce verrou, un second appel pourrait
    // recopier un autre contenu sur le fichier que le premier vient de contrôler. Le verrou
    // tient le temps de la transaction ; les autres requêtes passent par d'autres connexions.
    return withUser(deps.apiDb, userId, async (tx) => {
      const [lock] = await tx.execute<{ ok: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtextextended(${"document:" + requested}, 0)) as ok`,
      );
      if (!lock?.ok) return c.json({ error: "in_progress" }, 409);

      const row = await find(userId, requested);
      if (!row) return c.json({ error: "not_found" }, 404);
      if (row.storageKey !== null) return c.json(summary(row));
      // L'identifiant vient de la base : les clés du stockage sont sensibles à la casse.
      const id = row.id;

      const incoming = incomingKey(userId, id);
      const final = documentKey(userId, id);
      const declared = UPLOAD_TYPES[row.mime as keyof typeof UPLOAD_TYPES];
      const arrived = await store().head(incoming);
      // Envoi pas terminé ou échoué : l'élève peut réessayer tant que l'URL est valable.
      if (!arrived) return c.json({ error: "file_missing" }, 409);
      if (!declared || arrived.bytes < 1 || arrived.bytes > declared.maxBytes) {
        await discard(userId, id);
        return c.json({ error: "too_large" }, 413);
      }

      await store().copy(incoming, final);
      await store().delete(incoming);

      const [stored, start] = await Promise.all([
        store().head(final),
        store().readStart(final, SNIFF_BYTES),
      ]);
      // Le type vient des premiers octets du fichier, pas de ce que le navigateur a annoncé.
      const mime = sniffMime(start);
      if (!stored || !mime) {
        await discard(userId, id);
        return c.json({ error: "unsupported_type" }, 422);
      }
      if (stored.bytes < 1 || stored.bytes > UPLOAD_TYPES[mime].maxBytes) {
        await discard(userId, id);
        return c.json({ error: "too_large" }, 413);
      }

      const file = { documentId: id, mime, bytes: stored.bytes };
      if (!(await confirmUpload(deps.apiDb, userId, file))) {
        await discard(userId, id);
        return c.json({ error: "not_found" }, 404);
      }
      const confirmed = await find(userId, id);
      if (!confirmed) return c.json({ error: "not_found" }, 404);
      // Lecture du fichier par le worker. File indisponible : le dépôt reste acquis, le balai
      // du worker remettra le document en file.
      if (readable(confirmed)) {
        await deps.ingest?.enqueue(id).catch((err: unknown) => {
          const name = err instanceof Error ? err.name : "?";
          console.error(JSON.stringify({ level: "error", scope: "ingest-enqueue", name }));
        });
      }
      return c.json(summary(confirmed));
    });
  });

  // GET /v1/documents — les documents reçus de l'élève, du plus récent au plus ancien.
  routes.get("/", async (c) => {
    const rows = await withUser(deps.apiDb, c.get("userId"), (tx) =>
      tx
        .select(COLUMNS)
        .from(documents)
        .where(sql`${documents.storageKey} is not null`)
        .orderBy(desc(documents.createdAt))
        .limit(LIST_SIZE),
    );
    c.header("cache-control", "no-store");
    return c.json(DocumentList.parse({ documents: rows.map(summary) }));
  });

  routes.get("/:id", async (c) => {
    const id = c.req.param("id");
    const row = UUID.test(id) ? await find(c.get("userId"), id) : undefined;
    if (!row) return c.json({ error: "not_found" }, 404);
    c.header("cache-control", "no-store");
    return c.json(summary(row));
  });

  // GET /v1/documents/:id/pages — le texte lu par l'application, sous la RLS de l'élève.
  routes.get("/:id/pages", async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const row = UUID.test(id) ? await find(userId, id.toLowerCase()) : undefined;
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.status !== "ready") return c.json({ error: "not_ready" }, 409);
    const pages = await withUser(deps.apiDb, userId, (tx) =>
      tx
        .select({ index: documentPages.pageIndex, text: documentPages.textMd })
        .from(documentPages)
        .where(eq(documentPages.documentId, row.id))
        .orderBy(documentPages.pageIndex)
        .limit(MAX_PAGES),
    );
    c.header("cache-control", "no-store");
    return c.json(
      DocumentPages.parse({ pages: pages.map((p) => ({ index: p.index, text: p.text ?? "" })) }),
    );
  });

  // GET /v1/documents/:id/file — la photo du cours (STU-098), pour son seul propriétaire (RLS).
  // Seulement une fois lue : la photo stockée est alors la copie nettoyée par le worker, sans
  // métadonnées (STU-094). Relayée par l'API : la clé de stockage ne part jamais au navigateur.
  routes.get("/:id/file", async (c) => {
    if (await tooFast(c, "file")) return c.json({ error: "rate_limited" }, 429);
    const id = c.req.param("id");
    const row = UUID.test(id) ? await find(c.get("userId"), id.toLowerCase()) : undefined;
    if (!row || row.kind !== "image" || !row.storageKey) return c.json({ error: "not_found" }, 404);
    if (row.status !== "ready") return c.json({ error: "not_ready" }, 409);
    const bytes = await store().read(row.storageKey, UPLOAD_TYPES["image/jpeg"].maxBytes);
    // Le type annoncé vient du contenu, pas de la base : jamais autre chose qu'une image.
    const mime = sniffMime(bytes.subarray(0, SNIFF_BYTES));
    if (!mime?.startsWith("image/")) return c.json({ error: "not_found" }, 404);
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "content-type": mime,
      "content-length": String(bytes.byteLength),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-disposition": "inline",
    });
  });

  // GET /v1/documents/:id/figures — les illustrations repérées sur la photo (STU-101), RLS.
  routes.get("/:id/figures", async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const row = UUID.test(id) ? await find(userId, id.toLowerCase()) : undefined;
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.status !== "ready") return c.json({ error: "not_ready" }, 409);
    const figures = await withUser(deps.apiDb, userId, (tx) =>
      tx
        .select({
          index: documentFigures.figureIndex,
          page: documentFigures.pageIndex,
          label: documentFigures.label,
          decorative: documentFigures.decorative,
          width: documentFigures.width,
          height: documentFigures.height,
        })
        .from(documentFigures)
        .where(eq(documentFigures.documentId, row.id))
        .orderBy(documentFigures.figureIndex)
        .limit(MAX_FIGURES),
    );
    c.header("cache-control", "no-store");
    return c.json(DocumentFigures.parse({ figures }));
  });

  // GET /v1/documents/:id/figures/:n — une illustration découpée par le worker (STU-101), pour le
  // seul propriétaire. Même protections que la photo du cours.
  routes.get("/:id/figures/:n", async (c) => {
    if (await tooFast(c, "figure")) return c.json({ error: "rate_limited" }, 429);
    const id = c.req.param("id");
    const n = Number(c.req.param("n"));
    if (!UUID.test(id) || !Number.isInteger(n) || n < 1 || n > MAX_FIGURES) {
      return c.json({ error: "not_found" }, 404);
    }
    const userId = c.get("userId");
    const row = await find(userId, id.toLowerCase());
    if (!row || row.status !== "ready") return c.json({ error: "not_found" }, 404);
    // Seule une illustration enregistrée est servie : la ligne fait foi, pas l'objet.
    const [figure] = await withUser(deps.apiDb, userId, (tx) =>
      tx
        .select({ index: documentFigures.figureIndex })
        .from(documentFigures)
        .where(and(eq(documentFigures.documentId, row.id), eq(documentFigures.figureIndex, n))),
    );
    if (!figure) return c.json({ error: "not_found" }, 404);
    // Clé tirée du propriétaire de la session : la RLS a déjà vérifié que le document est à lui.
    const bytes = await store().read(figureKey(userId, row.id, n), FIGURE_MAX_BYTES);
    const mime = sniffMime(bytes.subarray(0, SNIFF_BYTES));
    if (mime !== "image/jpeg") return c.json({ error: "not_found" }, 404);
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "content-type": mime,
      "content-length": String(bytes.byteLength),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-disposition": "inline",
    });
  });

  // DELETE /v1/documents/:id — le fichier d'abord, puis la ligne : si le stockage est en panne,
  // la ligne reste et l'élève peut recommencer. Jamais de fichier sans ligne pour le retrouver.
  routes.delete("/:id", async (c) => {
    const userId = c.get("userId");
    if (!UUID.test(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    // La RLS autorise : seul le propriétaire trouve la ligne. Identifiant tel qu'en base.
    const row = await find(userId, c.req.param("id").toLowerCase());
    if (!row) return c.json({ error: "not_found" }, 404);
    await discard(userId, row.id, row.kind);
    return c.body(null, 204);
  });

  return routes;
}
