---
name: better-auth-dev-port-origin
description: "Use when Better Auth returns 403 INVALID_ORIGIN or a magic link points to the wrong port because the dev frontend started on another port — trust loopback origins in development only, rewrite the link, keep redirects relative without opening a redirect"
metadata:
  origin: auto-extracted
---

# Better Auth : frontend de dev sur un autre port

**Extracted:** 2026-11-15
**Context:** Better Auth (1.7.x) derrière un frontend qui relaie `/api/auth/*` (Nuxt, Next, Vite). Le port habituel est pris, le serveur de dev démarre sur un autre.

## Problem

Trois symptômes, une seule cause : `baseURL` et `trustedOrigins` sont figés sur le port prévu.

1. `POST /api/auth/sign-in/magic-link` répond `403 {"code":"INVALID_ORIGIN"}` : aucun email ne part.
2. Si la demande passe, le lien envoyé pointe vers le port prévu.
3. Après le clic, la redirection est reconstruite à partir de `baseURL`
   (`new URL(callbackURL, baseURL)`), même si `callbackURL` est relatif.

## Solution

Tout est conditionné à `env === "development"`. Test et production restent stricts.

1. **Origine** : `trustedOrigins` accepte une fonction `(request) => string[]`. Y ajouter
   l'origine exacte de l'en-tête `Origin` si elle est en `http:` et que `hostname` vaut
   `localhost`, `127.0.0.1` ou `[::1]` (égalité stricte dans un `Set`, après `new URL`).
   Pas de joker du type `http://localhost:*`.
2. **Lien** : `sendMagicLink(data, ctx)` reçoit la requête dans `ctx.request`. Remplacer
   l'origine de `data.url` par l'origine locale de la requête.
3. **Redirection** : dans l'enveloppe du handler, si `Location` commence par `${baseURL}/`,
   la rendre relative.
4. **Garde de configuration** : refuser `NODE_ENV=development` au démarrage si l'origine
   du site ou `baseURL` n'est pas en loopback.

## Piège : redirection ouverte

Better Auth accepte `callbackURL=/.//evil.example` (son contrôle ne refuse que `//` en tête).
`new URL("/.//evil.example", base)` donne `http://localhost:3000//evil.example`. Retirer
`base` laisse `//evil.example`, que le navigateur lit comme une URL vers un autre site.

Ne rendre la redirection relative que si le reste est un chemin sûr.

## Example

```ts
const path = location.slice(base.length);
// « //hôte » ou « /\hôte » partirait vers un autre site : la redirection reste absolue.
if (!/^\/(?![/\\])/.test(path)) return response;
headers.set("location", path);
```

Tests à écrire : origine locale sur un autre port acceptée en développement et refusée
ailleurs ; lien vers le bon port ; `Location` relatif avec cookie de session ;
`callbackURL: "/.//evil.example"` laisse un `Location` absolu ; `https://localhost`,
`localhost.evil.example` et `evil.localhost` refusés.

## Limites

- OAuth (Google…) reste lié à `baseURL` : l'URI de retour est enregistrée chez le fournisseur.
- En développement, toute page servie sur loopback passe le contrôle d'origine. À documenter.
- Reproduire avec `curl -H "origin: http://localhost:<port>"` consomme la limite de débit
  des liens magiques.

## When to Use

- `INVALID_ORIGIN` de Better Auth en local alors que la production fonctionne.
- Lien magique ou redirection qui renvoie vers un port où rien n'écoute.
- Avant d'ajouter un joker à `trustedOrigins` ou de désactiver le contrôle d'origine.
