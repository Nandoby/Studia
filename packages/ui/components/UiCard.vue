<script setup lang="ts">
withDefaults(defineProps<{ as?: "section" | "article" | "div" | "aside" }>(), { as: "section" });
</script>

<template>
  <component :is="as" class="rounded-card border border-transparent bg-surface p-6 text-ink">
    <slot />
  </component>
</template>
