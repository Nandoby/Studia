/**
 * Tokens de couleur du design system Studia, « Cahier & encre » (ADR-0006).
 * Source de vérité : `assets/css/main.css` doit reprendre exactement ces valeurs
 * (vérifié par tokens.test.ts), et chaque paire de CONTRAST_PAIRS est testée WCAG 2.2 AA.
 */
export const THEMES = ["light", "dark"] as const;
export type ThemeName = (typeof THEMES)[number];

export const COLOR_TOKENS = [
  "paper", // fond de page
  "surface", // cartes, champs
  "surface-muted", // zones secondaires
  "ink", // texte principal
  "ink-muted", // texte secondaire
  "border", // séparateurs décoratifs
  "border-strong", // contours de champs (1.4.11 : 3:1)
  "primary", // action principale (fond)
  "on-primary", // texte sur primary
  "accent", // surligneur orange (fond)
  "on-accent", // texte sur accent
  "highlight", // surlignage de texte (fond)
  "link", // liens et texte accentué
  "focus", // anneau de focus
  "danger",
  "success",
] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];

export const COLORS: Record<ThemeName, Record<ColorToken, string>> = {
  light: {
    paper: "#FBF8F1",
    surface: "#FFFFFF",
    "surface-muted": "#F3EDE0",
    ink: "#1B2A41",
    "ink-muted": "#55607A",
    border: "#E4DCCB",
    "border-strong": "#8C8373",
    primary: "#1B2A41",
    "on-primary": "#FBF8F1",
    accent: "#E8772E",
    "on-accent": "#1B2A41",
    highlight: "#FCD9B8",
    link: "#A84A12",
    focus: "#2E5FA8",
    danger: "#B42318",
    success: "#1E7048",
  },
  dark: {
    paper: "#121A26",
    surface: "#1C2638",
    "surface-muted": "#172030",
    ink: "#EDE6D6",
    "ink-muted": "#A3ADBD",
    border: "#2B3850",
    "border-strong": "#6B778A",
    primary: "#EDE6D6",
    "on-primary": "#121A26",
    accent: "#F0975A",
    "on-accent": "#121A26",
    highlight: "#5A3416",
    link: "#F0975A",
    focus: "#8DB4F2",
    danger: "#F59A8F",
    success: "#7BD3A6",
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
  // Champs inversés (STU-069 : fin d'accueil, pied de page) : --focus y prend on-primary.
  {
    fg: "on-primary",
    bg: "primary",
    min: MIN_UI_CONTRAST,
    usage: "anneau de focus sur champ inversé",
  },
  { fg: "paper", bg: "primary", min: MIN_UI_CONTRAST, usage: "bouton inverse (forme)" },
];
