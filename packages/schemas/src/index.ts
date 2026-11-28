import { z } from "zod";

/** Réponse de GET /health (API) — sert aussi de contrat de test du monorepo. */
export const HealthResponse = z.object({
  status: z.literal("ok"),
  service: z.string().min(1),
  version: z.string().min(1),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** Réponse de GET /v1/me : profil de l'utilisateur connecté. */
export const MeResponse = z.object({
  id: z.uuid(),
  email: z.email(),
  displayName: z.string().nullable(),
  locale: z.string().min(2),
  role: z.enum(["student", "teacher", "admin"]),
  ageBand: z.enum(["u15", "15_17", "adult"]).nullable(),
  /**
   * Niveau d'accès (STU-012, ADR-0005) :
   * - `onboarding` : âge non déclaré, rien d'autre n'est possible ;
   * - `restricted` : moins de 15 ans sans consentement parental (pas de dépôt, pas d'historique) ;
   * - `full` : accès complet.
   */
  access: z.enum(["onboarding", "restricted", "full"]),
  /** Consentement parental : requis seulement pour les moins de 15 ans. */
  guardianConsent: z.enum(["not_required", "missing", "pending", "granted"]),
});
export type MeResponse = z.infer<typeof MeResponse>;

/** POST /v1/me/age : déclaration d'âge (mois + année, jour non collecté). */
export const DeclareAgeRequest = z.object({
  birthYear: z.number().int().min(1900).max(2100),
  birthMonth: z.number().int().min(1).max(12),
});
export type DeclareAgeRequest = z.infer<typeof DeclareAgeRequest>;

/** POST /v1/me/guardian-consent : demande de consentement envoyée au tuteur. */
export const GuardianConsentRequest = z.object({
  guardianEmail: z.email().max(254),
});
export type GuardianConsentRequest = z.infer<typeof GuardianConsentRequest>;

/** Jeton reçu par le tuteur (dans le fragment de l'URL, transmis dans le corps). */
export const GuardianTokenRequest = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type GuardianTokenRequest = z.infer<typeof GuardianTokenRequest>;

/** Réponse des routes publiques du tuteur : le strict nécessaire pour un consentement éclairé. */
export const GuardianConsentStatus = z.object({
  status: z.enum(["pending", "granted"]),
  /** Email de l'élève masqué (« a***@exemple.fr ») pour que le tuteur reconnaisse son enfant. */
  studentEmail: z.string(),
});
export type GuardianConsentStatus = z.infer<typeof GuardianConsentStatus>;

/** Routes publiques de retrait (STU-062) : état du consentement désigné par le jeton de retrait. */
export const GuardianRevocationStatus = z.object({
  status: z.enum(["active", "revoked"]),
  /** Email de l'élève masqué, comme pour la confirmation. */
  studentEmail: z.string(),
});
export type GuardianRevocationStatus = z.infer<typeof GuardianRevocationStatus>;

/** Corps d'erreur de l'API : un code stable, traduit côté front (pas de texte en dur). */
export const ApiError = z.object({ error: z.string().min(1) });
export type ApiError = z.infer<typeof ApiError>;

/** Types de génération proposés à l'élève (voir docs/ARCHITECTURE.md). */
export const GenerationType = z.enum(["solution", "tutor", "notes", "deck", "quiz", "summary"]);
export type GenerationType = z.infer<typeof GenerationType>;

/** Longueur maximale d'un énoncé saisi (même borne que la contrainte en base). */
export const GENERATION_INPUT_MAX = 4000;

// Postgres refuse l'octet nul dans un texte : on l'écarte ici plutôt que d'échouer en base.
const studentText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes("\0"));

/**
 * POST /v1/generations, à partir d'un énoncé saisi : une solution pas à pas, ou le premier tour
 * d'un exercice guidé par le tuteur (STU-024, ADR-0009).
 */
export const CreateGenerationRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("solution"), input: studentText(GENERATION_INPUT_MAX) }),
  z.object({
    type: z.literal("tutor"),
    input: studentText(GENERATION_INPUT_MAX),
    /** Mode examen : fixé au lancement, le tuteur ne donne jamais la réponse. */
    exam: z.boolean().default(false),
  }),
  /**
   * Quiz (STU-030) ou fiche de révision (STU-027) tirés d'un cours déposé et déjà lu : pas
   * d'énoncé, le document suffit.
   */
  z.object({
    type: z.enum(["quiz", "notes"]),
    documentId: z.uuid(),
    /**
     * Langue de l'interface de l'élève au moment de la demande : celle des consignes et des
     * explications du quiz, quelle que soit la langue du document (un exercice d'anglais
     * s'explique en français à un élève francophone).
     */
    locale: z.enum(["fr", "en"]).optional(),
  }),
]);
export type CreateGenerationRequest = z.infer<typeof CreateGenerationRequest>;

/** Longueur maximale d'un message de l'élève au tuteur. */
export const TUTOR_MESSAGE_MAX = 2000;
/** Messages de l'élève par exercice guidé (un crédit couvre toute la conversation). */
export const TUTOR_MAX_REPLIES = 20;

/** POST /v1/generations/:id/replies : la réponse de l'élève au tuteur. */
export const TutorReplyRequest = z.object({ input: studentText(TUTOR_MESSAGE_MAX) });
export type TutorReplyRequest = z.infer<typeof TutorReplyRequest>;

/**
 * Verdict de modération d'un texte écrit par l'élève (STU-086, ADR-0010).
 * - `ok` : on répond normalement ;
 * - `blocked` : contenu nuisible sans rapport avec un travail scolaire, refus neutre ;
 * - `distress` : l'élève parle de sa propre détresse ou d'un danger qu'il subit, on affiche un
 *   message de soutien et des numéros d'aide.
 */
export const ModerationVerdict = z.object({
  verdict: z.enum(["ok", "blocked", "distress"]),
  category: z
    .enum(["self_harm", "abuse", "harassment", "sexual", "violence", "illegal", "hate", "other"])
    .optional(),
});
export type ModerationVerdict = z.infer<typeof ModerationVerdict>;

/** Un tour du tuteur, validé avant persistance (`generations.output`) et affichage. */
export const TutorTurn = z.object({
  reply: z.string().trim().min(1).max(4000),
  /** L'élève a trouvé la réponse finale : l'exercice est terminé. */
  solved: z.boolean(),
});
export type TutorTurn = z.infer<typeof TutorTurn>;

export const CreateGenerationResponse = z.object({
  generationId: z.uuid(),
  /** Chemin du flux SSE à ouvrir pour suivre la génération. */
  streamUrl: z.string().regex(/^\/v1\/generations\/[0-9a-f-]{36}\/stream$/),
});
export type CreateGenerationResponse = z.infer<typeof CreateGenerationResponse>;

/** Une étape de la solution : ce qu'on fait et pourquoi, puis le calcul (Markdown + LaTeX). */
export const SolutionStep = z.object({
  explanation: z.string().trim().min(1).max(4000),
  work: z.string().trim().max(4000).default(""),
});
export type SolutionStep = z.infer<typeof SolutionStep>;

/** Au-delà, la réponse du solveur est rejetée (et sa lecture s'arrête). */
export const SOLUTION_MAX_STEPS = 30;

/** Sortie du solveur, validée avant persistance (`generations.output`) et affichage. */
export const Solution = z.object({
  steps: z.array(SolutionStep).min(1).max(SOLUTION_MAX_STEPS),
  finalAnswer: z.string().trim().min(1).max(2000),
});
export type Solution = z.infer<typeof Solution>;

const ExerciseStatus = z.enum(["queued", "running", "succeeded", "failed", "canceled"]);

/** Un exercice dans l'historique de l'élève (GET /v1/generations) : solution ou exercice guidé. */
export const ExerciseSummary = z.object({
  id: z.uuid(),
  type: z.enum(["solution", "tutor"]),
  exam: z.boolean(),
  status: ExerciseStatus,
  /** Début de l'énoncé, pour le reconnaître dans la liste. */
  excerpt: z.string(),
  createdAt: z.string(),
});
export type ExerciseSummary = z.infer<typeof ExerciseSummary>;

export const ExerciseList = z.object({ exercises: z.array(ExerciseSummary) });
export type ExerciseList = z.infer<typeof ExerciseList>;

/**
 * Un exercice à réafficher (GET /v1/generations/:id) : l'énoncé, puis la solution ou les
 * échanges avec le tuteur. `pending` : une réponse est encore en cours, à suivre sur son flux.
 */
export const ExerciseDetail = z.object({
  id: z.uuid(),
  type: z.enum(["solution", "tutor"]),
  exam: z.boolean(),
  status: ExerciseStatus,
  input: z.string(),
  createdAt: z.string(),
  /** Code d'échec du premier tour (`moderated`, `distress`, `timeout`…), sinon null. */
  error: z.string().nullable(),
  solution: Solution.nullable(),
  /** Exercice guidé : chaque tour abouti, l'énoncé d'abord (`input` vide pour lui). */
  turns: z.array(z.object({ input: z.string(), reply: z.string(), solved: z.boolean() })),
  pending: CreateGenerationResponse.nullable(),
});
export type ExerciseDetail = z.infer<typeof ExerciseDetail>;

/* ── Quiz tiré d'un cours (STU-030, ADR-0013) ──────────────────────────────────────────── */

export const QUIZ_MIN_QUESTIONS = 3;
export const QUIZ_MAX_QUESTIONS = 5;

/**
 * Longueur minimale de la citation d'une leçon : en dessous, n'importe quel bout de phrase ferait
 * l'affaire. Vérifiée par le worker, comme la présence du passage dans le document.
 */
export const QUIZ_QUOTE_MIN = 20;
/** L'exercice pris pour modèle peut être court (« $2^5 =$ »), mais pas un fragment quelconque. */
export const QUIZ_MODEL_MIN = 6;

/**
 * Nature du document d'où part le quiz, décidée par le modèle :
 * - `lesson` : une leçon. Les questions portent sur son contenu, chacune cite le passage qui la
 *   justifie.
 * - `practice` : des exercices. Les questions sont de nouveaux exercices sur la même compétence,
 *   jamais ceux du document (c'est le travail de l'élève).
 */
export const QuizKind = z.enum(["lesson", "practice"]);
export type QuizKind = z.infer<typeof QuizKind>;

/**
 * Passage du document lié à la question, recopié mot pour mot et retrouvé par le worker : la
 * phrase qui justifie la réponse (leçon), ou l'exercice pris pour modèle (exercices).
 */
export const QuizSource = z.object({
  page: z.number().int().min(0),
  quote: z.string().trim().min(QUIZ_MODEL_MIN).max(300),
});

const quizQuestionBase = {
  prompt: z.string().trim().min(1).max(500),
  /** Pourquoi c'est la bonne réponse : montré après que l'élève a répondu. */
  explanation: z.string().trim().min(1).max(600),
  /** Toujours présent pour une leçon ; facultatif pour un exercice (rien à citer). */
  source: QuizSource.nullable(),
};

export const QuizQuestion = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("mcq"),
      ...quizQuestionBase,
      choices: z.array(z.string().trim().min(1).max(200)).min(3).max(4),
      /** Rang de la bonne réponse dans `choices`. */
      answer: z.number().int().min(0).max(3),
    }),
    z.object({
      kind: z.literal("true_false"),
      ...quizQuestionBase,
      answer: z.boolean(),
    }),
  ])
  .refine((q) => q.kind !== "mcq" || q.answer < q.choices.length, { path: ["answer"] })
  .refine((q) => q.kind !== "mcq" || new Set(q.choices).size === q.choices.length, {
    path: ["choices"],
  });
export type QuizQuestion = z.infer<typeof QuizQuestion>;

/** Résultat d'une génération `quiz` (`generations.output`), validé en entier avant affichage. */
export const Quiz = z
  .object({
    kind: QuizKind.default("lesson"),
    /** Ce que le quiz fait travailler, montré à l'élève : « le prétérit des verbes irréguliers ». */
    objective: z.string().trim().max(200).default(""),
    questions: z.array(QuizQuestion).min(QUIZ_MIN_QUESTIONS).max(QUIZ_MAX_QUESTIONS),
  })
  // Une leçon sans citation ne prouve rien : chaque question doit porter la sienne.
  .refine((quiz) => quiz.kind !== "lesson" || quiz.questions.every((q) => q.source !== null), {
    path: ["questions"],
  });
export type Quiz = z.infer<typeof Quiz>;

/**
 * GET /v1/quizzes/:id. `quiz` est null tant que la génération n'a pas abouti ; `error` porte le
 * code d'échec (`moderated`, `distress`, `llm_unavailable`…). Le document peut avoir été
 * supprimé depuis : le quiz reste lisible, sans lien vers le cours.
 */
export const QuizDetail = z.object({
  id: z.uuid(),
  status: ExerciseStatus,
  document: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  error: z.string().nullable(),
  quiz: Quiz.nullable(),
  createdAt: z.string(),
});
export type QuizDetail = z.infer<typeof QuizDetail>;

/* ── Fiche de révision tirée d'un cours (STU-027, ADR-0014) ───────────────────────────── */

/** Longueur minimale du passage qui appuie un point de la fiche, comme pour le quiz. */
export const NOTES_QUOTE_MIN = QUIZ_QUOTE_MIN;
/** En dessous, une fiche de cours n'apprend rien : elle est refusée plutôt que montrée. */
export const NOTES_MIN_POINTS = 3;
export const NOTES_MAX_POINTS = 30;
export const NOTES_MAX_SECTIONS = 8;
export const NOTES_MIN_STEPS = 2;
export const NOTES_MAX_STEPS = 10;

/**
 * Un point d'une fiche de cours, appuyé sur un passage du cours retrouvé mot pour mot :
 * - `definition` : un mot et ce qu'il veut dire (`term` renseigné) ;
 * - `rule` : une propriété, une règle, une formule ;
 * - `fact` : un fait ou une idée à retenir ;
 * - `example` : un exemple donné par le cours.
 */
export const NotePoint = z.object({
  type: z.enum(["definition", "rule", "fact", "example"]),
  term: z.string().trim().min(1).max(120).nullable().default(null),
  text: z.string().trim().min(1).max(600),
  source: QuizSource,
  /**
   * Rang d'une illustration du cours (STU-101, `DocumentFigure.index`) qui montre ce que dit le
   * point : sur la même page que le passage, jamais une décoration. Vérifié par le worker.
   */
  figure: z.number().int().min(1).nullable().default(null),
});
export type NotePoint = z.infer<typeof NotePoint>;

export const NoteSection = z.object({
  title: z.string().trim().min(1).max(120),
  points: z.array(NotePoint).min(1).max(NOTES_MAX_POINTS),
});
export type NoteSection = z.infer<typeof NoteSection>;

/** Une étape de méthode : ce qu'on fait, et pourquoi (Markdown + LaTeX). */
export const NoteStep = z.object({ text: z.string().trim().min(1).max(600) });

/**
 * Exemple résolu d'une fiche méthode : un exercice nouveau, jamais un de ceux du document (ce
 * sont les devoirs de l'élève).
 */
export const NoteExample = z.object({
  statement: z.string().trim().min(1).max(600),
  steps: z.array(z.string().trim().min(1).max(600)).min(1).max(NOTES_MAX_STEPS),
  answer: z.string().trim().min(1).max(300),
});

const notesBase = {
  title: z.string().trim().min(1).max(120),
  /** Ce que la fiche fait travailler, montré à l'élève, comme pour le quiz. */
  objective: z.string().trim().max(200).default(""),
};

/** Résultat d'une génération `notes` (`generations.output`), validé en entier avant affichage. */
export const Notes = z
  .discriminatedUnion("kind", [
    /** Leçon : fiche de cours, chaque point appuyé sur le cours. */
    z.object({
      kind: z.literal("lesson"),
      ...notesBase,
      sections: z.array(NoteSection).min(1).max(NOTES_MAX_SECTIONS),
      /** L'essentiel en quelques points, eux aussi appuyés sur le cours. */
      essentials: z.array(NotePoint).max(5).default([]),
    }),
    /** Exercices : fiche méthode, étapes et exemple résolu sur un exercice nouveau. */
    z.object({
      kind: z.literal("practice"),
      ...notesBase,
      steps: z.array(NoteStep).min(NOTES_MIN_STEPS).max(NOTES_MAX_STEPS),
      example: NoteExample.nullable(),
      /** Erreurs fréquentes à éviter. */
      pitfalls: z.array(z.string().trim().min(1).max(300)).max(5).default([]),
    }),
  ])
  .refine(
    (notes) =>
      notes.kind !== "lesson" ||
      notes.sections.reduce((n, s) => n + s.points.length, 0) >= NOTES_MIN_POINTS,
    { path: ["sections"] },
  );
export type Notes = z.infer<typeof Notes>;

/**
 * GET /v1/notes/:id. `notes` est null tant que la génération n'a pas abouti ; `error` porte le
 * code d'échec. Le document peut avoir été supprimé depuis : la fiche reste lisible.
 */
export const NotesDetail = z.object({
  id: z.uuid(),
  status: ExerciseStatus,
  document: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  error: z.string().nullable(),
  notes: Notes.nullable(),
  createdAt: z.string(),
});
export type NotesDetail = z.infer<typeof NotesDetail>;

/** Événements diffusés sur GET /v1/generations/:id/stream (SSE). */
export const SseEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status"), status: z.enum(["queued", "running"]) }),
  z.object({ type: z.literal("delta"), text: z.string() }),
  z.object({
    type: z.literal("step"),
    index: z.number().int().nonnegative(),
    /** Étape : ce qu'on fait et pourquoi (la méthode). Réponse finale : la réponse. */
    markdown: z.string().max(4000),
    /** Le calcul de l'étape, séparé pour pouvoir donner la méthode d'abord (indice). */
    work: z.string().max(4000).default(""),
    /**
     * « answer » : la réponse finale du solveur, après la dernière étape.
     * « reply » : un message du tuteur ; « solved » : son dernier message, l'exercice est résolu.
     */
    kind: z.enum(["step", "answer", "reply", "solved"]).default("step"),
  }),
  z.object({
    type: z.literal("artifact"),
    kind: z.enum(["card", "question", "note"]),
    id: z.string(),
  }),
  z.object({
    type: z.literal("usage"),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    cachedTokens: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), code: z.string(), message: z.string() }),
]);
export type SseEvent = z.infer<typeof SseEvent>;

/* ── Dépôt de fichiers (STU-016, ADR-0011) ─────────────────────────────────────────────── */

const MIB = 1024 * 1024;

/** Types de fichiers acceptés au dépôt, avec leur taille maximale. */
export const UPLOAD_TYPES = {
  "image/jpeg": { kind: "image", maxBytes: 20 * MIB },
  "image/png": { kind: "image", maxBytes: 20 * MIB },
  "image/webp": { kind: "image", maxBytes: 20 * MIB },
  "application/pdf": { kind: "pdf", maxBytes: 100 * MIB },
} as const;
export const UploadMime = z.enum(
  Object.keys(UPLOAD_TYPES) as [keyof typeof UPLOAD_TYPES, ...(keyof typeof UPLOAD_TYPES)[]],
);
export type UploadMime = z.infer<typeof UploadMime>;

export const DOCUMENT_TITLE_MAX = 120;

/** POST /v1/documents : l'élève annonce le fichier qu'il va envoyer. */
export const CreateDocumentRequest = z
  .object({
    /** Nom du fichier sur l'appareil de l'élève : sert de titre, jamais de chemin. */
    filename: z.string().trim().min(1).max(255),
    mime: UploadMime,
    bytes: z.number().int().min(1),
  })
  .refine((file) => file.bytes <= UPLOAD_TYPES[file.mime].maxBytes, {
    path: ["bytes"],
    message: "too_large",
  });
export type CreateDocumentRequest = z.infer<typeof CreateDocumentRequest>;

/**
 * Où en est la lecture du fichier par l'application (STU-018). `unsupported` : type de fichier
 * reçu mais pas encore lu (PDF).
 */
export const DocumentReading = z.enum(["pending", "ready", "failed", "unsupported"]);
export type DocumentReading = z.infer<typeof DocumentReading>;

/** Motif d'une lecture en échec, traduit côté site. */
export const DocumentReadingError = z.enum([
  "unreadable",
  "too_long",
  "unsupported",
  "unavailable",
]);
export type DocumentReadingError = z.infer<typeof DocumentReadingError>;

export const DocumentSummary = z.object({
  id: z.uuid(),
  kind: z.enum(["image", "pdf"]),
  title: z.string(),
  mime: UploadMime,
  bytes: z.number().int(),
  /** Faux tant que le fichier n'a pas été reçu et contrôlé. */
  received: z.boolean(),
  reading: DocumentReading,
  readingError: DocumentReadingError.nullable(),
  createdAt: z.string(),
});
export type DocumentSummary = z.infer<typeof DocumentSummary>;

/** GET /v1/documents/:id/pages : le texte lu, page par page (Markdown, formules en LaTeX). */
export const DocumentPages = z.object({
  pages: z.array(z.object({ index: z.number().int().min(0), text: z.string() })),
});
export type DocumentPages = z.infer<typeof DocumentPages>;

/**
 * GET /v1/documents/:id/figures — illustrations repérées sur la photo du cours (STU-101).
 * `label` est écrit par le modèle : donnée non fiable, affichée comme texte.
 */
export const DocumentFigure = z.object({
  index: z.number().int().min(1),
  page: z.number().int().min(0),
  label: z.string(),
  decorative: z.boolean(),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
});
export type DocumentFigure = z.infer<typeof DocumentFigure>;
export const DocumentFigures = z.object({ figures: z.array(DocumentFigure) });
export type DocumentFigures = z.infer<typeof DocumentFigures>;

export const DocumentList = z.object({ documents: z.array(DocumentSummary) });
export type DocumentList = z.infer<typeof DocumentList>;

/** Réponse à l'annonce : où et comment le navigateur envoie le fichier (PUT direct). */
export const CreateDocumentResponse = z.object({
  document: DocumentSummary,
  upload: z.object({
    url: z.url({ protocol: /^https?$/ }),
    headers: z.record(z.string(), z.string()),
    expiresAt: z.string(),
  }),
});
export type CreateDocumentResponse = z.infer<typeof CreateDocumentResponse>;
