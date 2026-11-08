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
  /** Vrai tant que la tranche d'âge n'est pas déclarée (inscription, STU-012). */
  onboardingRequired: z.boolean(),
});
export type MeResponse = z.infer<typeof MeResponse>;

/** Corps d'erreur de l'API : un code stable, traduit côté front (pas de texte en dur). */
export const ApiError = z.object({ error: z.string().min(1) });
export type ApiError = z.infer<typeof ApiError>;

/** Types de génération proposés à l'élève (voir docs/ARCHITECTURE.md). */
export const GenerationType = z.enum(["solution", "tutor", "notes", "deck", "quiz", "summary"]);
export type GenerationType = z.infer<typeof GenerationType>;

/** Événements diffusés sur GET /v1/generations/:id/stream (SSE). */
export const SseEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status"), status: z.enum(["queued", "running"]) }),
  z.object({ type: z.literal("delta"), text: z.string() }),
  z.object({
    type: z.literal("step"),
    index: z.number().int().nonnegative(),
    markdown: z.string(),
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
