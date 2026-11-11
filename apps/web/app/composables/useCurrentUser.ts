import { MeResponse } from "@studia/schemas";

/**
 * Utilisateur connecté, partagé entre rendu serveur et client (ADR-0007 : le cookie de session
 * est sur le domaine du site, le rendu serveur le transmet à l'API via le relais `/v1`).
 * `undefined` : pas encore chargé ; `null` : pas de session.
 */
export function useCurrentUser() {
  const user = useState<MeResponse | null | undefined>("current-user", () => undefined);
  // Lus ici (contexte Nuxt synchrone), utilisés plus tard dans refresh().
  const event = useRequestEvent();
  const cookie = useRequestHeaders(["cookie"]);

  async function fetchMe(): Promise<unknown> {
    if (import.meta.client) return $fetch("/v1/me");
    // Rendu serveur : l'API peut prolonger la session (Set-Cookie). On renvoie ce cookie au
    // navigateur, sinon la session expirerait 7 jours après la connexion malgré l'activité.
    const response = await $fetch.raw("/v1/me", { headers: cookie });
    if (event) {
      for (const setCookie of response.headers.getSetCookie()) {
        // API Node directement : les utilitaires h3 ne sont pas auto-importés dans l'application.
        event.node.res.appendHeader("set-cookie", setCookie);
      }
    }
    return response._data;
  }

  async function refresh(): Promise<MeResponse | null> {
    try {
      user.value = MeResponse.parse(await fetchMe());
    } catch (err) {
      if (httpStatusOf(err) !== 401) throw err;
      user.value = null;
    }
    return user.value;
  }

  async function ensure(): Promise<MeResponse | null> {
    return user.value === undefined ? refresh() : user.value;
  }

  function clear() {
    user.value = null;
  }

  return { user, refresh, ensure, clear };
}
