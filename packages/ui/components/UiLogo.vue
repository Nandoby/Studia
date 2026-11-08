<script setup lang="ts">
/** Nom de marque : non traduit, donc hors des catalogues i18n. */
const BRAND_NAME = "Studia";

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
    <!-- Monogramme : un cahier ouvert, souligné d'un trait de surligneur. -->
    <svg viewBox="0 0 32 32" class="size-8 shrink-0" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="var(--primary)" />
      <path
        d="M7 9.5c3-1.2 6-1.2 9 .6v13c-3-1.8-6-1.8-9-.6z M25 9.5c-3-1.2-6-1.2-9 .6v13c3-1.8 6-1.8 9-.6z"
        fill="none"
        stroke="var(--on-primary)"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <rect x="7" y="25" width="18" height="3" rx="1.5" fill="var(--accent)" />
    </svg>
    <span
      v-if="wordmark"
      class="font-display text-2xl font-semibold tracking-tight text-ink"
      aria-hidden="true"
      >{{ BRAND_NAME }}</span
    >
  </span>
</template>
