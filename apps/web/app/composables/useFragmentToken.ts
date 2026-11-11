import { GuardianTokenRequest } from "@studia/schemas";

/**
 * Jeton d'un lien envoyé au tuteur (`…#token=…`, ADR-0005) : lu dans le navigateur seulement
 * (le fragment ne part vers aucun serveur), puis retiré de la barre d'adresse et de l'historique
 * pour qu'un appareil partagé ne le garde pas. Null s'il est absent ou mal formé.
 * À appeler dans onMounted.
 */
export function readFragmentToken(): string | null {
  const candidate = new URLSearchParams(window.location.hash.slice(1)).get("token");
  if (window.location.hash) {
    history.replaceState(history.state, "", window.location.pathname + window.location.search);
  }
  return GuardianTokenRequest.safeParse({ token: candidate }).success ? candidate : null;
}
