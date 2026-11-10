<script setup lang="ts">
// « Comment ça marche » (STU-069) : une seule barre dont chaque segment a la longueur réelle de
// son étape. Déposer n'est qu'un trait ; comprendre et surtout réviser prennent la place.
const { t } = useI18n();

const STAGES = [
  { n: 1, grow: 1, fill: "bg-primary text-on-primary" },
  { n: 2, grow: 4, fill: "bg-highlight text-ink" },
  { n: 3, grow: 7, fill: "bg-surface-muted text-ink" },
] as const;
</script>

<template>
  <section id="comment-ca-marche" class="frame scroll-mt-8 pt-32 lg:pt-48" aria-labelledby="etapes">
    <h2 id="etapes" v-reveal class="max-w-[16ch] text-title">{{ t("home.stages.title") }}</h2>

    <ol
      data-ui
      role="list"
      :aria-label="t('home.stages.label')"
      class="mt-10 flex flex-col gap-1.5 lg:mt-16 lg:flex-row"
    >
      <li
        v-for="(stage, i) in STAGES"
        :key="stage.n"
        v-reveal="i"
        class="flex min-w-[16%] flex-col forced-colors:border max-lg:min-h-[calc(var(--g)*1.5rem+8rem)] max-lg:p-5 lg:[flex:var(--g)_1_0]"
        :class="[stage.fill, 'lg:bg-transparent lg:text-ink']"
        :style="{ '--g': stage.grow }"
      >
        <span class="text-statement font-semibold lg:h-[22vh] lg:w-full lg:p-5" :class="stage.fill">
          {{ t(`home.stages.d${stage.n}`) }}
        </span>
        <span class="mt-2 max-w-[24ch] text-lg lg:mt-4 lg:pr-4">{{
          t(`home.stages.c${stage.n}`)
        }}</span>
      </li>
    </ol>
  </section>
</template>
