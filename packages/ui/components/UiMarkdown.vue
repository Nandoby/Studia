<script setup lang="ts">
/**
 * Texte écrit par le modèle : Markdown et formules LaTeX, nettoyé avant affichage
 * (`renderMarkdown` : HTML échappé, ni lien ni image, DOMPurify).
 */
import "katex/dist/katex.min.css";
import { computed } from "vue";
import { renderMarkdown } from "../src/markdown.ts";

const props = defineProps<{ source: string }>();
const html = computed(() => renderMarkdown(props.source));
</script>

<template>
  <!-- Une formule ne peut pas déborder de son bloc (\raisebox, \rule géants) : contenu rogné. -->
  <!-- eslint-disable vue/no-v-html -- HTML produit et assaini par renderMarkdown (DOMPurify). -->
  <div
    class="flex flex-col gap-3 overflow-x-auto overflow-y-hidden wrap-break-word contain-paint [&_.katex-display]:overflow-x-auto [&_.katex-display]:py-1 [&_code]:rounded-control [&_code]:bg-surface-muted [&_code]:px-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6"
    v-html="html"
  />
  <!-- eslint-enable vue/no-v-html -->
</template>
