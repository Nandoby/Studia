<script setup lang="ts">
// « Pour les parents » (STU-069) : les faits dans la marge, l'engagement sur l'axe, puis ce que
// Studia fait et refuse. Uniquement des engagements du produit (CLAUDE.md), aucune preuve inventée.
const { t } = useI18n();
const FACTS = [1, 2, 3] as const;
const ITEMS = [1, 2, 3, 4] as const;
</script>

<template>
  <section
    id="parents"
    class="frame grid scroll-mt-8 grid-cols-12 gap-x-4 gap-y-12 pt-32 md:gap-x-6 md:pt-48"
    aria-labelledby="parents-titre"
  >
    <div class="col-span-12 flex flex-col gap-6 md:col-span-8 md:col-start-5 md:row-start-1">
      <h2 id="parents-titre" v-reveal class="text-title">{{ t("home.parents.title") }}</h2>
      <p v-reveal="1" class="max-w-[42ch] text-statement">{{ t("home.parents.body") }}</p>
    </div>

    <dl
      class="col-span-12 grid grid-cols-2 gap-6 md:col-span-3 md:row-start-1 md:flex md:flex-col md:self-end md:pb-1"
    >
      <div v-for="n in FACTS" :key="n" v-reveal="n" class="flex flex-col gap-1">
        <dt class="text-sm text-ink-muted">{{ t(`home.parents.f${n}Label`) }}</dt>
        <dd class="text-lg font-semibold">{{ t(`home.parents.f${n}`) }}</dd>
      </div>
    </dl>

    <div v-reveal class="col-span-12 md:col-span-4 md:col-start-5">
      <h3 class="font-display text-statement font-bold">{{ t("home.parents.doesTitle") }}</h3>
      <ul role="list" class="mt-4 flex flex-col gap-1.5">
        <li v-for="n in ITEMS" :key="n" class="bg-surface px-4 py-3 text-lg forced-colors:border">
          {{ t(`home.parents.does${n}`) }}
        </li>
      </ul>
    </div>
    <div v-reveal="1" class="col-span-12 md:col-span-4">
      <h3 class="font-display text-statement font-bold">{{ t("home.parents.refusesTitle") }}</h3>
      <ul role="list" class="mt-4 flex flex-col gap-1.5">
        <li
          v-for="n in ITEMS"
          :key="n"
          class="bg-surface-muted px-4 py-3 text-lg forced-colors:border"
        >
          {{ t(`home.parents.refuses${n}`) }}
        </li>
      </ul>
    </div>
  </section>
</template>
