# ADR-0008 — Générations : création, crédits et worker

- **Statut** : Accepté
- **Date** : 2026-11-11
- **Tickets** : STU-021, STU-022, STU-023
- **Complète** : ADR-0002 (accès à Claude), ADR-0004 (rôles Postgres)

## Contexte

Le solveur pas à pas est la première fonction qui appelle Claude pour un élève. Il fallait
décider qui crée une génération, qui dépense et rend les crédits, qui appelle le modèle, et
comment la réponse arrive à l'écran étape par étape.

Contraintes déjà posées : l'API se connecte en `studia_api`, sans aucun droit hors `withUser`
(ADR-0004) ; le ledger de crédits est en ajout seul ; une génération enregistre ses jetons et son
coût ; le contenu fourni par l'élève est une donnée non fiable.

## Décision

### Qui fait quoi

- **L'API** valide la forme de la demande (`POST /v1/generations`), crée la génération, met un job
  en file (BullMQ, file `generate`) et répond `202` avec l'URL du flux. Elle n'appelle jamais le
  modèle.
- **Le worker** (rôle propriétaire) prend le job, appelle Claude, publie les événements dans
  `@studia/events` et enregistre le résultat. L'API les diffuse en SSE (STU-022).

### Création et crédits : dans la base, en une transaction

L'API n'a le droit d'écrire ni dans `generations` ni dans `credit_ledger`. Elle appelle, sous
`withUser`, la fonction `studia_start_generation(type, énoncé)` (`SECURITY DEFINER`, migration
0011), qui n'agit que pour l'utilisateur courant et fait tout d'un seul tenant :

1. vérifie l'accès complet (âge déclaré, accord parental si moins de 15 ans) ;
2. verrouille la ligne de l'élève, pour que deux demandes simultanées ne dépensent pas deux fois
   le dernier crédit ;
3. refuse au-delà de trois générations en cours ;
4. accorde les crédits du mois s'ils ne l'ont pas encore été (clé `grant:<élève>:<AAAA-MM>`) ;
5. vérifie le solde, crée la génération et réserve un crédit (clé `reserve:<génération>`).

Le modèle n'est pas un paramètre : il est choisi par le worker (routeur de `packages/prompts`).

### Unité de crédit

- **Un crédit = une génération.** Les crédits restent internes, l'élève ne les voit pas comme une
  monnaie (décision du 2026-11-11 sur l'offre).
- Pas d'ajustement sur l'usage réel tant que le prix est d'un crédit par génération : le coût
  réel (jetons, millionièmes d'euro) est enregistré sur la génération pour le suivi.
- **Échec = remboursement** (clé `refund:<génération>`, une seule fois) : refus du modèle,
  réponse inexploitable, panne, job impossible à mettre en file.
- **Exception : pas de remboursement si une étape a déjà été montrée à l'élève.** Sinon un
  énoncé conçu pour casser la fin de la réponse (ligne en trop, réponse tronquée) donnerait des
  solutions gratuites. Le worker arrête aussi la lecture dès que la réponse devient
  inexploitable, pour ne pas payer la suite.
- Offre gratuite : **30 crédits par mois**, accordés à la première génération du mois (valeur
  confirmée le 2026-11-11).
- **Remise à zéro mensuelle** (décision du 2026-11-11) : les crédits non utilisés ne se cumulent
  pas. À la première génération d'un mois, le solde restant est retiré (motif `expiry`, clé
  `expire:<élève>:<AAAA-MM>`) avant l'octroi du mois. Le ledger reste append-only. Limite connue :
  un remboursement qui arrive après le changement de mois s'ajoute au nouveau solde (un crédit).

### Solveur : une ligne JSON par étape

Le modèle écrit une ligne JSON par étape, puis une ligne pour la réponse finale. Chaque ligne
complète est validée par Zod et publiée aussitôt (événement `step`), sans attendre la fin. À la
fin, l'ensemble est validé (`Solution`) puis stocké dans `generations.output`. L'énoncé va dans le
tour utilisateur, jamais dans les consignes, entouré de balises `<enonce>` (les balises présentes
dans la saisie sont neutralisées) : c'est une donnée, pas une instruction.

Mesure du 2026-11-11 (Haiku 5.5, exercice de 4e) : première étape après 1,4 s, réponse complète
en 2,5 s, 0,00025 €. Rejoué après le balisage de l'énoncé : même ordre de grandeur (1,3 s, 2,8 s,
0,00031 €) ; un énoncé qui demande de changer de format ou qui referme la balise ne fait pas
dévier la réponse.

### Affichage : la méthode d'abord

L'événement `step` porte la méthode (`markdown`) et le calcul (`work`) séparément. Sur l'écran
`/exercice`, rien n'est montré d'emblée : l'élève demande un indice (la méthode de l'étape
suivante), puis le calcul, puis l'étape suivante ; la réponse finale ne vient qu'à la fin
(décision du 2026-11-11). Les étapes arrivent plus vite que l'élève n'avance : la révélation est
un état du navigateur, pas du serveur.

Le texte du modèle est rendu par `UiMarkdown` (`packages/ui`) : Markdown sans HTML, sans lien ni
image, formules KaTeX (`trust: false`), puis DOMPurify. Tout autre affichage d'un texte de modèle
passe par ce composant.

### Données

- `generations.input` : l'énoncé saisi (4000 caractères au plus). Donnée personnelle, supprimée
  avec le compte.
- `generations.output` : la solution validée, pour la réafficher après la diffusion.
- `generations.error` : un code (`refused`, `invalid_output`, `llm_unavailable`…), jamais le
  message d'origine.

## Conséquences

- Une dépendance npm d'un package `@studia/*` doit figurer dans le `package.json` de l'app qui
  le bundle (ADR-0003) : le worker déclare `@anthropic-ai/sdk`, `ioredis`, `postgres`…
- Le worker a besoin de `DATABASE_URL` (rôle propriétaire) et de `REDIS_URL`. Sans clé d'API, il
  démarre et les générations échouent avec remboursement.
- **Pas de rejeu automatique** d'un job : rejouer rappellerait le modèle. Une génération dont le
  worker meurt en cours est close par le **balai** du worker (STU-086) : au démarrage puis toutes
  les cinq minutes, ce qui est en attente ou en cours depuis plus de 15 minutes passe en échec
  (`timeout`), le crédit est rendu et le flux reçoit la fin.
- **Historique** (STU-086) : `GET /v1/generations` (les 20 derniers exercices) et
  `GET /v1/generations/:id` (énoncé, solution ou échanges, réponse encore en cours), lus sous RLS.
  Sur `/exercice`, l'adresse garde l'exercice (`?e=<id>`) : un rechargement le réaffiche, une
  explication rouverte s'affiche en entier, un exercice guidé peut être poursuivi.
- **Pas d'escalade automatique** vers un modèle supérieur après une réponse inexploitable : les
  étapes sont déjà affichées. À traiter avec STU-086.
- L'énoncé n'est pas modéré avant l'appel (STU-086) ; le mode examen arrive avec STU-024.
- Le banc d'essai (STU-083) utilise encore sa propre consigne de solution : à aligner sur
  `SOLUTION_PROMPT`.
