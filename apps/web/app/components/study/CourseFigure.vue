<script setup lang="ts">
// Une illustration découpée dans la photo du cours (STU-101, ADR-0015), servie par l'API. Sa
// description vient d'un modèle, d'après l'image de l'élève : donnée non fiable, utilisée
// seulement comme texte alternatif (jamais interprétée). Introuvable : simplement masquée. Jamais
// agrandie au-delà de sa taille réelle : une petite vignette resterait floue.
import type { DocumentFigure } from "@studia/schemas";

const props = withDefaults(
  defineProps<{
    documentId: string;
    figure: DocumentFigure;
    /** « small » : vignette d'une galerie (cours) ; « large » : à côté d'un point de la fiche. */
    size?: "small" | "large";
  }>(),
  { size: "large" },
);
const { t } = useI18n();

const src = computed(() => `/v1/documents/${props.documentId}/figures/${props.figure.index}`);
const broken = ref(false);
</script>

<template>
  <figure v-if="!broken" class="m-0">
    <a
      :href="src"
      target="_blank"
      rel="noopener"
      class="block w-fit max-w-full rounded-card bg-paper p-2 forced-colors:border"
      :aria-label="t('documents.figures.open', { label: figure.label })"
    >
      <img
        :src="src"
        :alt="figure.label"
        :width="figure.width"
        :height="figure.height"
        loading="lazy"
        decoding="async"
        class="h-auto w-auto max-w-full rounded-card object-contain"
        :class="size === 'small' ? 'max-h-32' : 'max-h-72'"
        :style="{ maxWidth: `min(100%, ${figure.width}px)` }"
        data-testid="figure"
        @error="broken = true"
      />
    </a>
  </figure>
</template>
