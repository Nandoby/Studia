<script setup lang="ts">
import { computed } from "vue";

export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

const props = withDefaults(
  defineProps<{
    variant?: ButtonVariant;
    size?: ButtonSize;
    type?: "button" | "submit" | "reset";
    disabled?: boolean;
    /** Action en cours : bouton inactif, annoncé occupé (aria-busy). */
    loading?: boolean;
    block?: boolean;
  }>(),
  { variant: "primary", size: "md", type: "button", disabled: false, loading: false, block: false },
);

// Bordure transparente : invisible d'ordinaire, elle dessine le contour en contraste forcé.
const VARIANTS: Record<ButtonVariant, string> = {
  primary: "border border-transparent bg-primary text-on-primary hover:opacity-90",
  // Surligneur : texte encre, jamais blanc (contraste 2,95:1 seulement).
  accent: "border border-transparent bg-accent text-on-accent hover:brightness-95",
  secondary: "border border-border-strong bg-surface text-ink hover:bg-surface-muted",
  ghost: "text-ink hover:bg-surface-muted",
};

// Cibles ≥ 24 px (2.5.8) ; 44 px par défaut pour le tactile.
const SIZES: Record<ButtonSize, string> = {
  sm: "min-h-9 px-3 text-sm",
  md: "min-h-11 px-5 text-base",
  lg: "min-h-13 px-7 text-lg",
};

const classes = computed(() => [
  "inline-flex items-center justify-center gap-2 rounded-control font-semibold",
  "transition disabled:cursor-not-allowed disabled:opacity-55",
  "aria-disabled:cursor-progress",
  VARIANTS[props.variant],
  SIZES[props.size],
  props.block ? "w-full" : "",
]);

/**
 * Pendant le chargement, le bouton reste focusable (pas d'attribut disabled : le focus serait
 * perdu, 2.4.3) mais est marqué aria-disabled et ignore les clics et soumissions.
 */
function onClick(event: MouseEvent) {
  if (props.loading) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}
</script>

<template>
  <button
    :type="type"
    :class="classes"
    :disabled="disabled"
    :aria-disabled="loading || undefined"
    :data-variant="variant"
    @click.capture="onClick"
  >
    <span
      v-if="loading"
      class="size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
      aria-hidden="true"
    />
    <slot />
  </button>
</template>
