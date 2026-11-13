<script setup lang="ts">
/**
 * Message de soutien quand un élève parle de sa propre détresse (STU-086, ADR-0010) : Studia
 * ne répond pas à sa place, il oriente vers des personnes dont c'est le métier. Numéros
 * gratuits en France ; aucun parent n'est prévenu.
 */
const { t } = useI18n();

const lines = computed(() => [
  { number: "3114", label: t("solver.help.line3114") },
  { number: "119", label: t("solver.help.line119") },
  { number: "3018", label: t("solver.help.line3018") },
]);
</script>

<template>
  <UiCard as="div" class="flex flex-col gap-4">
    <h2 class="text-statement">{{ t("solver.help.title") }}</h2>
    <p class="max-w-[52ch] text-lg">{{ t("solver.help.body") }}</p>
    <ul class="flex flex-col gap-2">
      <li v-for="line in lines" :key="line.number" class="flex flex-wrap items-baseline gap-x-3">
        <a :href="`tel:${line.number}`" class="text-statement font-medium text-link underline">
          {{ line.number }}
        </a>
        <span>{{ line.label }}</span>
      </li>
    </ul>
    <p class="max-w-[52ch] font-medium">{{ t("solver.help.emergency") }}</p>
    <p class="max-w-[52ch] text-ink-muted">{{ t("solver.help.adult") }}</p>
  </UiCard>
</template>
