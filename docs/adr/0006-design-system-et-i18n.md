# ADR-0006 — Design system « Intercalaires » et internationalisation

- **Statut** : Accepté
- **Date** : 2026-11-08 (identité remplacée le 2026-11-11, STU-071)
- **Tickets** : STU-013, STU-014, STU-069, STU-071
- **Précise** : ADR-0001 (Tailwind 4, `@nuxtjs/i18n`)

## Contexte

Le front n'avait ni identité, ni composants, ni traductions. Public en partie mineur, francophone
d'abord ; exigences : WCAG 2.2 AA, thèmes clair et sombre, aucun texte en dur, SEO multilingue,
aucune ressource chargée depuis un tiers hors UE.

## Décision

### Identité « Intercalaires » (STU-071)

La première identité, « Cahier & encre » (papier crème, encre bleu nuit, orange, Fraunces et
Inter), faisait vieillot pour des élèves de 11 à 18 ans et reprenait la palette crème + orange
devenue la marque visuelle des assistants IA. Elle est remplacée par « Intercalaires », choisie
parmi trois maquettes (skill `design-taste-frontend`, direction « one motif ») pour une raison de
plus : l'identité doit se transposer telle quelle dans l'application mobile (STU-049).

- **Idée** : les intercalaires du classeur de l'élève. Une couleur par matière dans l'appli, une
  couleur par section sur le site ; l'onglet (coins hauts arrondis, `rounded-tab`) est le motif
  des boutons, des onglets et de la navigation.
- Papier `#F6F6F3` (blanc cassé neutre, pas de crème), encre vert bouteille `#0D2A1C`, jaune
  `#F6E016` pour l'action qui compte, bandes de marque vert bouteille (`brand`) ; thème sombre
  vert nuit (`#0B1D14` / `#EEF2EC`). Huit couleurs d'onglet claires (`tab-*`), identiques dans
  les deux thèmes, toujours avec un texte vert bouteille (`on-tab`).
- **Police** : **Gabarito** (licence OFL), une seule famille, 400 pour le texte et 700 pour les
  titres. Choisie plutôt que Roundo (licence Fontshare floue sur l'auto-hébergement et
  l'intégration dans une application).
- Monogramme original : un intercalaire jaune et son onglet ; nom en minuscules, « studia ».
- **Tokens** (`packages/ui/src/tokens.ts`) : 27 couleurs par thème, source de vérité, sans nom
  propre au web (réutilisables par l'appli).
  `assets/css/main.css` en reprend les valeurs (test de synchronisation) et les expose à Tailwind
  (`bg-paper`, `text-ink`, `bg-accent`…).
- **Contraste testé** : chaque association couleur/fond autorisée est listée (`CONTRAST_PAIRS`) et
  vérifiée dans les deux thèmes (4,5:1 texte, 3:1 contours et focus).
- **Piège de la palette** : le blanc sur le jaune est illisible. Règle : tout texte sur `accent`
  est en `on-accent` (testé) ; sur une bande de marque, l'anneau de focus prend `on-brand`.
- Polices **auto-hébergées** (`@fontsource-variable`) : aucune requête vers Google Fonts (RGPD).

### Composants et thème

- `packages/ui` est un **layer Nuxt** (`extends: ["@studia/ui"]`) : CSS, composants `Ui*`
  (bouton, champ, carte, logo, sélecteur de thème) et composable `useTheme`.
- Composants en Vue pur (imports explicites) testés avec `@vue/test-utils` ; aucun texte
  intégré : libellés et noms accessibles passés par props ou slots.
- Accessibilité de base : focus visible 3 px contrasté, cibles d'au moins 24 px (2.5.8 ; 44 px
  pour les boutons et champs par défaut), `prefers-reduced-motion`, contraste forcé (contours et
  option cochée restent visibles), libellé toujours visible avec mention « obligatoire »,
  erreurs reliées et annoncées (`aria-describedby`, `aria-invalid`, `aria-live`), bouton en
  chargement qui garde le focus (`aria-disabled` plutôt que `disabled`), annonce des
  changements de page (`NuxtRouteAnnouncer`).
- Thème : `system | light | dark` dans le cookie fonctionnel `studia_theme` (posé à la demande de
  l'utilisateur, sans consentement), appliqué en SSR par `data-theme` (pas de flash) ; `system`
  laisse le CSS suivre `prefers-color-scheme`.

### Internationalisation

- `packages/i18n` : catalogues `fr.json` (référence) et `en.json`, liste des langues. Tests :
  mêmes clés, mêmes variables, aucune valeur vide, tutoiement, typographie française (apostrophe
  `’`, espace insécable avant `? ! ; :`).
- `@nuxtjs/i18n`, stratégie `prefix_except_default` : `/` en français, `/en` en anglais.
  **Pas de redirection selon le navigateur** : chaque URL a une langue stable (SEO, cache).
- Chaque page pose `lang` sur `<html>`, les liens `hreflang` (+ `x-default`) et la canonique, en
  URL absolues via `NUXT_PUBLIC_I18N_BASE_URL`. Les pages d'erreur (non indexées) n'ont que
  `lang`. En production, le serveur refuse de démarrer si cette URL n'est pas en https.
- Sélecteur de langue : de vrais liens, nom de chaque langue balisé dans sa langue (`lang`).
- Clés typées : `DefineLocaleMessage` étend le schéma du catalogue français.
- Textes en dur interdits par `vue/no-bare-strings-in-template` (eslint-plugin-vue).

### Direction artistique (STU-069, revue STU-071)

STU-069 a posé la mise en scène (cadre, échelle, mouvement, pièce vivante) ; STU-071 l'a
reprise avec l'identité « Intercalaires ».

- **Cadre** : `.frame` (une seule paire de marges, 20 px puis 32 px) et une grille de 12 colonnes.
- **Classeur** : le premier écran, sur la bande de marque, empile un intercalaire par section ;
  chaque onglet est un lien vers sa section (navigation mobile comprise), et chaque section s'ouvre
  sur un intercalaire de la même couleur (`HomeDivider`). Le dernier, couleur papier, ouvre sur
  l'exercice à essayer.
- **Typographie** : cinq tailles visibles (`text-display`, `text-title`, `text-statement`,
  `text-lg`, `text-sm`) ; Gabarito 700 pour les titres, 400 pour le texte.
- **Matière** : aplats pleins (bandes vert bouteille, champ jaune de fin, onglets de couleur),
  angles doux (`--radius-control: 0.75rem`, `--radius-card: 1rem`, `rounded-tab`). Ni ombre au
  repos, ni dégradé, ni filet décoratif.
- **Images** : le produit se montre par ses propres fragments d'interface (exercice, fiche,
  flashcard, quiz), pas par des photos d'illustration.
- **Pièce vivante** : sur l'accueil, un exercice dont on révèle les étapes en choisissant la
  question qui y mène (`<details>` : sans JavaScript, au clavier, au lecteur d'écran), présenté
  comme l'écran « étape par étape » de l'application.
- **Mouvement** : titre à lignes masquées, entrées décalées, apparition au défilement
  (`v-reveal`), retour d'appui sur les boutons. Transform et opacity uniquement, conditionné à
  `html.js` (retiré si l'application ne démarre pas) et désactivé en mouvement réduit.

## Conséquences

- Toute nouvelle couleur ou association passe par `tokens.ts` et ses tests de contraste.
- Toute nouvelle chaîne visible passe par les deux catalogues (le test de parité bloque sinon).
- Ajouter une langue : un catalogue, une entrée dans `LOCALES`, un fichier `i18n/locales/xx.ts`.
- La règle ESLint Vue est à activer à la main (le hook ECC protège `eslint.config.mjs`).
- Suivi : préchargement des sous-ensembles latins des polices (le navigateur ne télécharge déjà
  que les sous-ensembles utiles grâce à `unicode-range`).
- Direction artistique : toute nouvelle page part du cadre ; les écrans (STU-064…) reprennent les
  mêmes tailles, les cartes `rounded-card` sur papier pour les formulaires, les bandes de marque
  et le champ jaune pour les moments forts. Les couleurs de matière (STU-072) prennent les
  onglets `tab-*`.
- Application mobile (STU-049) : mêmes tokens, même police (OFL, intégrable), même motif d'onglet
  (barre d'onglets, en-tête de matière).
