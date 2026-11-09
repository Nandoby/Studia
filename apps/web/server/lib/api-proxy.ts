/**
 * Relais du site vers l'API (ADR-0007) : logique pure, testée sans serveur.
 */

/** En-têtes d'IP fournis par le client : jamais transmis tels quels à l'API. */
export const SPOOFABLE_IP_HEADERS = [
  "x-forwarded-for",
  "forwarded",
  "x-real-ip",
  "x-studia-client-ip",
] as const;

/**
 * URL cible dans l'API pour une requête reçue par le site, ou null si le chemin sort du
 * préfixe relayé (`/v1/../health`, encodages de `..`…). La requête est conservée.
 */
export function proxyTarget(apiUrl: string, prefix: string, requestPath: string): URL | null {
  if (!requestPath.startsWith("/")) return null;
  // Rejet des barres obliques ou points encodés : l'API pourrait les décoder après coup.
  if (/%2f|%5c|%2e/i.test(requestPath.split("?")[0] ?? "")) return null;

  const api = new URL(apiUrl);
  // Résolution sur une origine fictive : normalise `.` et `..` sans quitter le chemin.
  const parsed = new URL(requestPath, "http://relay.invalid");
  // `//hôte/…` serait lu comme une URL vers un autre hôte : refusé.
  if (parsed.origin !== "http://relay.invalid") return null;
  const { pathname } = parsed;
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;

  const target = new URL(api.origin);
  target.pathname = `${api.pathname.replace(/\/$/, "")}${pathname}`;
  target.search = parsed.search;
  return target;
}

/**
 * En-têtes d'IP à transmettre : seule l'adresse de la socket reçue par le site fait foi.
 * Aucune valeur si l'IP est inconnue (appel interne du rendu serveur).
 */
export function forwardedIpHeaders(socketIp: string | undefined): Record<string, string> {
  return socketIp ? { "x-forwarded-for": socketIp } : {};
}
