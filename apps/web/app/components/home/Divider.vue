<script setup lang="ts">
/**
 * Intercalaire de section (STU-071) : un onglet de couleur et, dessous, le panneau qui porte le
 * titre. Même couleur que l'onglet correspondant du premier écran, pour que la page se lise
 * comme un classeur.
 */
import type { TabToken } from "@studia/ui/tokens";

const props = withDefaults(
  defineProps<{
    color: TabToken;
    /** id du titre, cible de aria-labelledby. */
    headingId: string;
    /** Position de l'onglet : à gauche, au centre ou à droite, comme dans un vrai classeur. */
    position?: "start" | "center" | "end";
  }>(),
  { position: "start" },
);

const tabPosition = computed(
  () => ({ start: "", center: "sm:ml-[30%]", end: "sm:ml-auto" })[props.position],
);
</script>

<template>
  <div v-reveal class="flex flex-col text-on-tab [--focus:var(--on-tab)]">
    <!-- L'onglet : une forme de couleur, comme sur un vrai intercalaire. Le titre est dessous. -->
    <span
      class="h-8 w-40 rounded-tab forced-colors:border sm:w-56"
      :class="tabPosition"
      :style="{ backgroundColor: `var(--${color})` }"
      aria-hidden="true"
    />
    <div
      class="flex flex-col gap-6 rounded-tr-card rounded-b-card px-5 py-8 forced-colors:border md:px-8 md:py-12 lg:flex-row lg:items-end lg:justify-between"
      :class="position === 'start' ? '' : 'sm:rounded-tl-card'"
      :style="{ backgroundColor: `var(--${color})` }"
    >
      <h2 :id="headingId" class="max-w-[18ch] text-title">
        <slot name="title" />
      </h2>
      <div v-if="$slots.default" class="max-w-[42ch] text-statement">
        <slot />
      </div>
    </div>
  </div>
</template>
