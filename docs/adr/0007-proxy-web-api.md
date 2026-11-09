# ADR-0007 — Le site relaie l'API (même origine)

- **Statut** : Accepté
- **Date** : 2026-11-09
- **Ticket** : STU-067
- **Complète** : ADR-0004 (Better Auth dans l'API), ADR-0006 (front Nuxt)

## Contexte

Le front (Nuxt, `apps/web`) et l'API (Hono, `apps/api`) sont deux processus. Better Auth vit dans
l'API et pose le cookie de session. Les écrans d'inscription (STU-064) doivent savoir, dès le
rendu serveur, si l'élève est connecté et à quelle étape il en est (âge, consentement parental).

Deux options :

1. **Appels directs** du navigateur vers `api.<domaine>` en CORS avec cookies. Le cookie est posé
   sur l'hôte de l'API : le serveur Nuxt ne le reçoit pas, l'état connecté n'est connu qu'après
   chargement côté client (écran intermédiaire, flash, redirections tardives).
2. **Relais par Nuxt** : le site expose `/api/auth/*` et `/v1/*` et les transmet à l'API.

## Décision

Option 2. Le navigateur ne parle qu'au site ; l'API n'est pas exposée publiquement.

- Routes serveur Nuxt `server/routes/api/auth/[...].ts` et `server/routes/v1/[...].ts`, qui
  transmettent méthode, chemin, requête, corps et cookies à `NUXT_API_URL` (adresse interne).
  Le chemin est normalisé puis vérifié : il doit rester sous le préfixe relayé (`..` refusé).
- **Cookie de session sur le domaine du site** (`studia.session_token`, `HttpOnly`,
  `SameSite=Lax`, `Secure` en production) : le rendu serveur le transmet à l'API pour lire
  `GET /v1/me`.
- **`BETTER_AUTH_URL` = origine du site** : les liens magiques pointent vers
  `https://<site>/api/auth/magic-link/verify…`, relayé à l'API. `WEB_ORIGIN` reste l'origine
  du site (contrôles CSRF de Better Auth et de `/v1/*` inchangés : l'en-tête `Origin` du
  navigateur est transmis tel quel).
- **IP du client** : le relais écrase `X-Forwarded-For` avec l'adresse de la socket reçue par
  Nuxt et supprime `Forwarded`, `X-Real-IP` et l'en-tête interne de l'API. L'API déclare le
  site dans `TRUSTED_PROXIES` : elle ne croit `X-Forwarded-For` que s'il vient de lui
  (ADR-0004). Si Nuxt est lui-même derrière un équilibreur, il faudra lire l'IP fournie par
  celui-ci (à traiter avec le déploiement).
- Le rendu serveur appelle les mêmes routes : un seul chemin vers l'API, mêmes contrôles.

## Conséquences

- Pas de CORS en usage normal (même origine). La config CORS de l'API reste, inoffensive.
- **En production, l'API ne doit être joignable que par le site** (réseau privé) : sinon un
  client qui l'atteint directement depuis une adresse de `TRUSTED_PROXIES` pourrait choisir
  son IP. En local, `TRUSTED_PROXIES=127.0.0.1,::1` est acceptable.
- Un saut réseau de plus par appel d'API (même machine ou même réseau privé : négligeable).
- Le streaming SSE (générations) passera par le même relais : le relais ne doit pas mettre la
  réponse en mémoire tampon (à vérifier quand les générations arriveront).
- Variables : `NUXT_API_URL` (site), `BETTER_AUTH_URL` = origine du site, `TRUSTED_PROXIES`
  (API).
