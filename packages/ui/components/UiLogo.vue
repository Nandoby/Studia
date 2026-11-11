<script setup lang="ts">
/** Nom de marque : non traduit, donc hors des catalogues i18n. */
const BRAND_NAME = "studia";

withDefaults(
  defineProps<{
    /** Nom accessible du logo (ex. « Studia, accueil »), fourni par l'appelant (i18n). */
    label: string;
    wordmark?: boolean;
  }>(),
  { wordmark: true },
);
</script>

<template>
  <span class="inline-flex items-center gap-2" role="img" :aria-label="label">
    <!-- Monogramme : un intercalaire jaune et son onglet, le motif de toute l'identité. -->
    <svg viewBox="0 0 32 32" class="size-8 shrink-0" aria-hidden="true" focusable="false">
      <path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h8A2.5 2.5 0 0 1 16 5.5V8H3z" fill="var(--accent)" />
      <rect x="3" y="7" width="26" height="22" rx="3" fill="var(--accent)" />
      <path
        d="M9 15h14M9 20.5h9"
        stroke="var(--on-accent)"
        stroke-width="2.4"
        stroke-linecap="round"
      />
    </svg>
    <!-- Couleur héritée : le même logo sur le papier et sur les bandes de marque. -->
    <span
      v-if="wordmark"
      class="font-display text-2xl font-bold tracking-tight text-current"
      aria-hidden="true"
      >{{ BRAND_NAME }}</span
    >
  </span>
</template>
