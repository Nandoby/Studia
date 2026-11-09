export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "inverse";
export type ButtonSize = "sm" | "md" | "lg";

// Bordure transparente : invisible d'ordinaire, elle dessine le contour en contraste forcé.
const VARIANTS: Record<ButtonVariant, string> = {
  primary: "border border-transparent bg-primary text-on-primary hover:opacity-90",
  // Surligneur : texte encre, jamais blanc (contraste 2,95:1 seulement).
  accent: "border border-transparent bg-accent text-on-accent hover:brightness-95",
  secondary: "border border-border-strong bg-surface text-ink hover:bg-surface-muted",
  ghost: "text-ink hover:bg-surface-muted",
  // Sur un champ inversé (bg-primary) : le papier devient le bouton, dans les deux thèmes.
  inverse: "border border-transparent bg-paper text-ink hover:bg-surface-muted",
};

// Cibles ≥ 24 px (2.5.8) ; 44 px par défaut pour le tactile.
const SIZES: Record<ButtonSize, string> = {
  sm: "min-h-9 px-3 text-sm",
  md: "min-h-11 px-5 text-base",
  lg: "min-h-13 px-7 text-lg",
};

/**
 * Classes d'un bouton du design system. Sert à UiButton et aux liens qui doivent ressembler à
 * un bouton (une navigation reste un vrai lien, 4.1.2) : un seul endroit à faire évoluer.
 */
export function buttonClasses(
  options: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean } = {},
): string {
  const { variant = "primary", size = "md", block = false } = options;
  return [
    "inline-flex items-center justify-center gap-2 rounded-control font-semibold no-underline",
    "transition duration-150 ease-out active:scale-[0.97] motion-reduce:active:scale-100",
    "disabled:cursor-not-allowed disabled:opacity-55",
    "aria-disabled:cursor-progress",
    VARIANTS[variant],
    SIZES[size],
    block ? "w-full" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
