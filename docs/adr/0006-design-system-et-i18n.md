# ADR-0006 — Design system « Cahier & encre » et internationalisation

- **Statut** : Accepté
- **Date** : 2026-11-08
- **Tickets** : STU-013, STU-014
- **Précise** : ADR-0001 (Tailwind 4, `@nuxtjs/i18n`)

## Contexte

Le front n'avait ni identité, ni composants, ni traductions. Public en partie mineur, francophone
d'abord ; exigences : WCAG 2.2 AA, thèmes clair et sombre, aucun texte en dur, SEO multilingue,
aucune ressource chargée depuis un tiers hors UE.

## Décision

### Identité « Cahier & encre »

- Papier crème `#FBF8F1`, encre bleu nuit `#1B2A41`, surligneur orange `#E8772E` ; thème sombre
  « nuit » (`#121A26` / `#EDE6D6`). Titres en **Fraunces** (serif éditoriale), texte en **Inter**.
  Monogramme original : un cahier ouvert souligné d'un trait de surligneur.
- **Tokens** (`packages/ui/src/tokens.ts`) : 16 couleurs sémantiques par thème, source de vérité.
  `assets/css/main.css` en reprend les valeurs (test de synchronisation) et les expose à Tailwind
  (`bg-paper`, `text-ink`, `bg-accent`…).
- **Contraste testé** : chaque association couleur/fond autorisée est listée (`CONTRAST_PAIRS`) et
  vérifiée dans les deux thèmes (4,5:1 texte, 3:1 contours et focus).
- **Piège de la palette** : le blanc sur l'orange ne fait que 2,95:1. Règle : le surligneur reçoit
  toujours un texte encre (`on-accent`) ; en texte, l'orange devient `link` (`#A84A12`, 5,4:1).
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

### Direction artistique (STU-069, 2026-11-09)

Les tokens ne suffisaient pas : sans mise en scène, le site paraissait plat. La direction,
choisie avec le skill `design-taste-frontend` (direction « editorial-report », palette et polices
conservées), tient en une phrase : **la marge de la copie à grands carreaux devient l'axe de la
page** ; on écrit dans la colonne, la méthode s'annote dans la marge.

- **Cadre** : `.frame` (une seule paire de marges, 20 px puis 32 px) et une grille de 12 colonnes.
  L'axe est le début de la 5ᵉ colonne (un tiers de la largeur) : titres et textes partent de là,
  la zone de gauche porte des notes, des faits ou reste vide. Sur téléphone, l'axe se replie sur
  la marge.
- **Typographie** : cinq tailles visibles (`text-display`, `text-title`, `text-statement`,
  `text-lg`, `text-sm`) ; Fraunces 800 pour les titres, Inter pour le texte.
- **Matière** : réglure Séyès (`UiSeyes`), champs de couleur pleins (encre inversée, surligneur),
  angles droits (`--radius-control: 0`). Ni ombre au repos, ni dégradé, ni filet décoratif.
- **Images** : le produit se montre par ses propres fragments d'interface (copie, fiche,
  flashcard, quiz), pas par des photos d'illustration.
- **Pièce vivante** : sur l'accueil, un exercice dont on révèle les étapes en choisissant la
  question qui y mène (`<details>` : sans JavaScript, au clavier, au lecteur d'écran).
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
- Direction artistique : toute nouvelle page part du cadre et de l'axe ; les écrans d'application
  (STU-064…) reprennent les mêmes tailles, la copie Séyès pour les formulaires et le champ inversé
  pour les moments forts.
