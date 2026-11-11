/** Statut HTTP d'une erreur $fetch, s'il y en a un. */
export function httpStatusOf(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "statusCode" in err) {
    const { statusCode } = err as { statusCode?: unknown };
    return typeof statusCode === "number" ? statusCode : undefined;
  }
  return undefined;
}

/** Code d'erreur stable renvoyé par l'API (`{ error: "…" }`), s'il y en a un. */
export function apiErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "data" in err) {
    const { data } = err as { data?: unknown };
    if (typeof data === "object" && data !== null && "error" in data) {
      const { error } = data as { error?: unknown };
      return typeof error === "string" ? error : undefined;
    }
  }
  return undefined;
}
