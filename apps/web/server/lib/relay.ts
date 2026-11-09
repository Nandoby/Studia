// h3 (defineEventHandler, proxyRequest…) et useRuntimeConfig : auto-importés par Nitro.
import { forwardedIpHeaders, proxyTarget, SPOOFABLE_IP_HEADERS } from "./api-proxy.ts";

/** En-têtes de mandataire qu'un client pourrait forger : retirés avant le relais. */
const STRIPPED_HEADERS = [...SPOOFABLE_IP_HEADERS, "x-forwarded-host", "x-forwarded-proto"];

/**
 * Taille maximale d'un corps relayé. h3 lit le corps en mémoire avant de l'envoyer : sans
 * limite ici, un envoi énorme saturerait le site avant que l'API ne le refuse.
 * À revoir (flux) quand les dépôts de fichiers passeront par le relais.
 */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Relais vers l'API pour un préfixe donné (ADR-0007) : `/api/auth` (Better Auth) ou `/v1`.
 * Cookies, corps et réponse (y compris Set-Cookie et redirections) passent tels quels.
 */
export function relayTo(prefix: string) {
  return defineEventHandler((event) => {
    const { apiUrl } = useRuntimeConfig(event);
    const target = proxyTarget(apiUrl, prefix, event.path);
    if (!target) throw createError({ statusCode: 404, statusMessage: "Not Found" });

    if (event.method !== "GET" && event.method !== "HEAD") {
      const length = getRequestHeader(event, "content-length");
      // Corps sans longueur annoncée (chunked) : refusé, on ne peut pas le borner à l'avance.
      if (length === undefined && getRequestHeader(event, "transfer-encoding")) {
        throw createError({ statusCode: 411, statusMessage: "Length Required" });
      }
      if (Number(length ?? 0) > MAX_BODY_BYTES) {
        throw createError({ statusCode: 413, statusMessage: "Payload Too Large" });
      }
    }

    // IP de la socket, jamais celle annoncée par le client (l'API fait confiance au site).
    const socketIp = getRequestIP(event, { xForwardedFor: false });
    for (const name of STRIPPED_HEADERS) Reflect.deleteProperty(event.node.req.headers, name);

    return proxyRequest(event, target.href, {
      headers: forwardedIpHeaders(socketIp),
      // Les redirections (lien magique → espace) vont au navigateur avec leur Set-Cookie :
      // suivies ici, le cookie de session serait perdu.
      fetchOptions: { redirect: "manual" },
      // Données personnelles : jamais mises en cache (navigateur, CDN).
      onResponse: (e) => setResponseHeader(e, "cache-control", "no-store"),
    });
  });
}
