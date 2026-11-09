<script setup lang="ts">
import { computed } from "vue";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "../utils/buttonClasses.ts";

export type { ButtonSize, ButtonVariant };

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

const classes = computed(() =>
  buttonClasses({ variant: props.variant, size: props.size, block: props.block }),
);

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
