/**
 * Tokens de couleur du design system Studia, « Intercalaires » (ADR-0006, STU-071).
 * Source de vérité : `assets/css/main.css` doit reprendre exactement ces valeurs
 * (vérifié par tokens.test.ts), et chaque paire de CONTRAST_PAIRS est testée WCAG 2.2 AA.
 * Les mêmes tokens serviront à l'application mobile (STU-049) : aucun nom propre au web.
 */
export const THEMES = ["light", "dark"] as const;
export type ThemeName = (typeof THEMES)[number];

/** Couleurs d'onglet (une par matière dans l'appli, une par section sur l'accueil). */
export const TAB_TOKENS = [
  "tab-mint",
  "tab-blue",
  "tab-apricot",
  "tab-salmon",
  "tab-teal",
  "tab-pink",
  "tab-lime",
  "tab-grey",
] as const;
export type TabToken = (typeof TAB_TOKENS)[number];

export const COLOR_TOKENS = [
  "paper", // fond de page
  "surface", // cartes, champs
  "surface-muted", // zones secondaires, panneaux
  "ink", // texte principal (vert bouteille)
  "ink-muted", // texte secondaire
  "border", // séparateurs décoratifs
  "border-strong", // contours de champs (1.4.11 : 3:1)
  "primary", // action principale (fond)
  "on-primary", // texte sur primary
  "accent", // jaune : l'action qui compte (fond)
  "on-accent", // texte sur accent
  "highlight", // surlignage de texte (fond)
  "link", // liens et texte accentué
  "focus", // anneau de focus
  "danger",
  "success",
  "brand", // bandes de marque : en-tête, premier écran, pied de page
  "on-brand", // texte sur brand
  ...TAB_TOKENS,
  "on-tab", // texte sur un onglet, identique dans les deux thèmes
] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];

/** Onglets : mêmes teintes claires dans les deux thèmes, texte toujours vert bouteille. */
const TABS: Record<TabToken | "on-tab", string> = {
  "tab-mint": "#8FD3B0",
  "tab-blue": "#A9C9FF",
  "tab-apricot": "#FFC978",
  "tab-salmon": "#FF9F7A",
  "tab-teal": "#86D8DF",
  "tab-pink": "#FFB8CB",
  "tab-lime": "#D6E36A",
  "tab-grey": "#D3D8D4",
  "on-tab": "#0D2A1C",
};

export const COLORS: Record<ThemeName, Record<ColorToken, string>> = {
  light: {
    paper: "#F6F6F3",
    surface: "#FFFFFF",
    "surface-muted": "#EBEBE6",
    ink: "#0D2A1C",
    "ink-muted": "#4D5C54",
    border: "#DCDCD5",
    "border-strong": "#7A857E",
    primary: "#0D2A1C",
    "on-primary": "#F6F6F3",
    accent: "#F6E016",
    "on-accent": "#0D2A1C",
    highlight: "#FAF0A0",
    link: "#1C6B44",
    focus: "#2E5FA8",
    danger: "#B42318",
    success: "#1E7048",
    brand: "#0D2A1C",
    "on-brand": "#F6F6F3",
    ...TABS,
  },
  dark: {
    paper: "#0B1D14",
    surface: "#13291D",
    "surface-muted": "#102318",
    ink: "#EEF2EC",
    "ink-muted": "#A8B7AE",
    border: "#22392C",
    "border-strong": "#6E8377",
    primary: "#EEF2EC",
    "on-primary": "#0B1D14",
    accent: "#F6E016",
    "on-accent": "#0B1D14",
    highlight: "#4A4210",
    link: "#F3E35A",
    focus: "#8DB4F2",
    danger: "#F59A8F",
    success: "#7BD3A6",
    brand: "#143524",
    "on-brand": "#EEF2EC",
    ...TABS,
  },
};

/** Texte : 4,5:1 (1.4.3). Composants d'interface et focus : 3:1 (1.4.11, 2.4.13). */
export const MIN_TEXT_CONTRAST = 4.5;
export const MIN_UI_CONTRAST = 3;

export interface ContrastPair {
  fg: ColorToken;
  bg: ColorToken;
  min: number;
  usage: string;
}

/** Associations autorisées. Toute nouvelle association couleur/fond s'ajoute ici. */
export const CONTRAST_PAIRS: ContrastPair[] = [
  { fg: "ink", bg: "paper", min: MIN_TEXT_CONTRAST, usage: "texte courant" },
  { fg: "ink", bg: "surface", min: MIN_TEXT_CONTRAST, usage: "texte sur carte" },
  { fg: "ink", bg: "surface-muted", min: MIN_TEXT_CONTRAST, usage: "texte sur zone secondaire" },
  { fg: "ink", bg: "highlight", min: MIN_TEXT_CONTRAST, usage: "texte surligné" },
  { fg: "ink-muted", bg: "paper", min: MIN_TEXT_CONTRAST, usage: "texte secondaire" },
  { fg: "ink-muted", bg: "surface", min: MIN_TEXT_CONTRAST, usage: "aide de champ" },
  { fg: "ink-muted", bg: "surface-muted", min: MIN_TEXT_CONTRAST, usage: "texte secondaire" },
  { fg: "on-primary", bg: "primary", min: MIN_TEXT_CONTRAST, usage: "bouton principal" },
  { fg: "on-accent", bg: "accent", min: MIN_TEXT_CONTRAST, usage: "bouton accent" },
  { fg: "link", bg: "paper", min: MIN_TEXT_CONTRAST, usage: "lien" },
  { fg: "link", bg: "surface", min: MIN_TEXT_CONTRAST, usage: "lien sur carte" },
  { fg: "link", bg: "surface-muted", min: MIN_TEXT_CONTRAST, usage: "lien sur zone secondaire" },
  { fg: "danger", bg: "paper", min: MIN_TEXT_CONTRAST, usage: "message d'erreur" },
  { fg: "danger", bg: "surface", min: MIN_TEXT_CONTRAST, usage: "erreur de champ" },
  { fg: "success", bg: "paper", min: MIN_TEXT_CONTRAST, usage: "message de succès" },
  { fg: "border-strong", bg: "paper", min: MIN_UI_CONTRAST, usage: "contour de champ" },
  { fg: "border-strong", bg: "surface", min: MIN_UI_CONTRAST, usage: "contour de champ" },
  {
    fg: "border-strong",
    bg: "surface-muted",
    min: MIN_UI_CONTRAST,
    usage: "contour du bouton secondaire au survol",
  },
  { fg: "focus", bg: "paper", min: MIN_UI_CONTRAST, usage: "anneau de focus" },
  { fg: "focus", bg: "surface", min: MIN_UI_CONTRAST, usage: "anneau de focus" },
  { fg: "primary", bg: "paper", min: MIN_UI_CONTRAST, usage: "bouton principal (forme)" },
  { fg: "primary", bg: "surface", min: MIN_UI_CONTRAST, usage: "barre de progression sur carte" },
  // Zone de dépôt survolée par un fichier : contour et anneau de focus encre (--focus: var(--ink)).
  { fg: "ink", bg: "highlight", min: MIN_UI_CONTRAST, usage: "contour et focus sur surlignage" },
  // Bandes de marque (en-tête, premier écran, pied de page) : --focus y prend on-brand.
  { fg: "on-brand", bg: "brand", min: MIN_TEXT_CONTRAST, usage: "texte sur bande de marque" },
  { fg: "on-brand", bg: "brand", min: MIN_UI_CONTRAST, usage: "anneau de focus sur bande" },
  { fg: "accent", bg: "brand", min: MIN_UI_CONTRAST, usage: "bouton jaune sur bande (forme)" },
  // Champ jaune (fin d'accueil) : texte encre, focus encre, bouton principal.
  { fg: "on-accent", bg: "accent", min: MIN_UI_CONTRAST, usage: "anneau de focus sur champ jaune" },
  { fg: "brand", bg: "accent", min: MIN_UI_CONTRAST, usage: "bouton de marque sur champ jaune" },
  // Onglets : texte vert bouteille, et l'anneau de focus encre (--focus: var(--on-tab)).
  ...TAB_TOKENS.flatMap((bg): ContrastPair[] => [
    { fg: "on-tab", bg, min: MIN_TEXT_CONTRAST, usage: "texte sur onglet" },
    { fg: "on-tab", bg, min: MIN_UI_CONTRAST, usage: "anneau de focus sur onglet" },
  ]),
];
