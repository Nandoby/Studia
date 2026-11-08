import { z } from "zod";

/** Réponse de GET /health (API) — sert aussi de contrat de test du monorepo. */
export const HealthResponse = z.object({
  status: z.literal("ok"),
  service: z.string().min(1),
  version: z.string().min(1),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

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
