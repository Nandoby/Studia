<script setup lang="ts">
// « Pour les parents » (STU-069, intercalaire STU-071) : l'engagement, les faits, puis ce que
// Studia fait et refuse. Uniquement des engagements du produit (CLAUDE.md), aucune preuve inventée.
const { t } = useI18n();
const FACTS = [1, 2, 3] as const;
const ITEMS = [1, 2, 3, 4] as const;
</script>

<template>
  <section
    id="parents"
    class="frame grid scroll-mt-8 grid-cols-12 gap-x-4 gap-y-12 pt-24 md:gap-x-6 lg:pt-36"
    aria-labelledby="parents-titre"
  >
    <HomeDivider class="col-span-12" color="tab-apricot" heading-id="parents-titre" position="end">
      <template #title>{{ t("home.parents.title") }}</template>
      {{ t("home.parents.body") }}
    </HomeDivider>

    <dl class="col-span-12 grid grid-cols-2 gap-6 md:col-span-3 md:flex md:flex-col">
      <div v-for="n in FACTS" :key="n" v-reveal="n" class="flex flex-col gap-1">
        <dt class="text-sm text-ink-muted">{{ t(`home.parents.f${n}Label`) }}</dt>
        <dd class="text-lg font-semibold">{{ t(`home.parents.f${n}`) }}</dd>
      </div>
    </dl>

    <div v-reveal class="col-span-12 md:col-span-4 md:col-start-5">
      <h3 class="text-statement">{{ t("home.parents.doesTitle") }}</h3>
      <ul role="list" class="mt-4 flex flex-col gap-3">
        <li v-for="n in ITEMS" :key="n" class="flex items-baseline gap-3 text-lg">
          <span
            class="size-3 shrink-0 rounded-tab bg-accent forced-colors:border"
            aria-hidden="true"
          />
          {{ t(`home.parents.does${n}`) }}
        </li>
      </ul>
    </div>
    <div v-reveal="1" class="col-span-12 md:col-span-4">
      <h3 class="text-statement">{{ t("home.parents.refusesTitle") }}</h3>
      <ul role="list" class="mt-4 flex flex-col gap-3">
        <li v-for="n in ITEMS" :key="n" class="flex items-baseline gap-3 text-lg">
          <span
            class="size-3 shrink-0 rounded-tab bg-tab-salmon forced-colors:border"
            aria-hidden="true"
          />
          {{ t(`home.parents.refuses${n}`) }}
        </li>
      </ul>
    </div>
  </section>
</template>
