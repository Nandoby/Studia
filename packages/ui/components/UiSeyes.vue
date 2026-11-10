<script setup lang="ts">
/**
 * Réglure Séyès (« grands carreaux ») : le motif de la copie d'écolier, en fond d'une surface
 * positionnée (`relative`). Décoratif : masqué aux technologies d'assistance. Pas de 8 px, carreau
 * de 32 px : un texte en `leading-8` s'écrit sur les lignes.
 */
import { useId } from "vue";

const id = useId();
</script>

<template>
  <svg
    class="pointer-events-none absolute inset-0 size-full forced-colors:hidden"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <pattern :id="id" width="32" height="32" patternUnits="userSpaceOnUse">
        <path d="M0 8.5H32M0 16.5H32M0 24.5H32" style="stroke: var(--border)" stroke-width="1" />
        <path
          d="M0 0.5H32M0.5 0V32"
          style="stroke: var(--border-strong)"
          stroke-opacity="0.35"
          stroke-width="1"
        />
      </pattern>
    </defs>
    <rect width="100%" height="100%" :fill="`url(#${id})`" />
  </svg>
</template>
