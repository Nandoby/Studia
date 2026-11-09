/** Statut HTTP d'une erreur $fetch, s'il y en a un. */
export function httpStatusOf(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "statusCode" in err) {
    const { statusCode } = err as { statusCode?: unknown };
    return typeof statusCode === "number" ? statusCode : undefined;
  }
  return undefined;
}
