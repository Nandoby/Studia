/** File BullMQ des générations : l'API y dépose un job, le worker le traite. */
export const GENERATE_QUEUE = "generate";

export interface GenerateJob {
  generationId: string;
}
