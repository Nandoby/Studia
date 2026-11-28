<script setup lang="ts">
// Icônes de la fiche de révision (STU-099) : purement décoratives, le texte voisin dit la même
// chose. Tracés simples à 24 px, en `currentColor`, pour suivre la couleur du texte et les deux
// thèmes (et la mobile, STU-049).
export type NoteIconName =
  "definition" | "rule" | "fact" | "example" | "star" | "warning" | "check";

defineProps<{ name: NoteIconName }>();

const PATHS: Record<NoteIconName, string[]> = {
  // Livre ouvert.
  definition: [
    "M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5",
    "M12 6.5C14 5 17 4.5 20 5v13c-3-.5-6 0-8 1.5",
    "M12 6.5v13",
  ],
  // Règle graduée.
  rule: ["M3.5 15.5l12-12 5 5-12 12z", "M7.5 11.5l2 2", "M10.5 8.5l2 2", "M13.5 5.5l2 2"],
  // Punaise.
  fact: ["M9 3h6", "M10 3v6l-3 4h10l-3-4V3", "M12 13v8"],
  // Ampoule.
  example: [
    "M9 18h6",
    "M10 21h4",
    "M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3z",
  ],
  // Étoile.
  star: ["M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"],
  // Panneau attention.
  warning: ["M12 4L2.5 20h19z", "M12 10v4", "M12 17h.01"],
  // Coche.
  check: ["M5 12.5l4.5 4.5L19 7.5"],
};
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    class="shrink-0"
  >
    <path v-for="(d, index) in PATHS[name]" :key="index" :d="d" />
  </svg>
</template>
