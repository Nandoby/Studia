<script setup lang="ts">
// « Un cours, quatre façons de l'apprendre » (STU-069) : une bande de quatre panneaux de largeurs
// inégales, chacun un fragment réel du produit tiré du même cours. Le survol élargit un panneau.
const { t } = useI18n();
const QUIZ = [
  { key: "quizA", right: false },
  { key: "quizB", right: true },
  { key: "quizC", right: false },
] as const;
</script>

<template>
  <section class="pt-32 md:pt-48" aria-labelledby="supports">
    <div class="frame grid grid-cols-12 gap-x-4 md:gap-x-6">
      <h2
        id="supports"
        v-reveal
        class="col-span-12 max-w-[22ch] text-statement md:col-span-8 md:col-start-5"
      >
        {{ t("home.showcase.title") }}
      </h2>
    </div>

    <figure class="mt-10 md:mt-16">
      <div class="band">
        <article
          data-ui
          class="panel forced-colors:border bg-primary text-on-primary"
          style="--g: 5"
        >
          <h3 class="panel-title">{{ t("home.showcase.explainTitle") }}</h3>
          <dl class="mt-6 flex max-w-[34ch] flex-col gap-4">
            <div>
              <dt class="text-sm font-semibold">{{ t("home.showcase.tutor") }}</dt>
              <dd>{{ t("home.showcase.tutor1") }}</dd>
            </div>
            <div class="self-end bg-paper px-4 py-3 text-ink">
              <dt class="text-sm font-semibold">{{ t("home.showcase.student") }}</dt>
              <dd class="font-display text-xl">{{ t("home.showcase.student1") }}</dd>
            </div>
            <div>
              <dt class="text-sm font-semibold">{{ t("home.showcase.tutor") }}</dt>
              <dd>{{ t("home.showcase.tutor2") }}</dd>
            </div>
          </dl>
        </article>

        <article data-ui class="panel bg-surface text-ink forced-colors:border" style="--g: 3">
          <h3 class="panel-title">{{ t("home.showcase.sheetTitle") }}</h3>
          <p class="mt-6 font-display text-xl font-semibold">
            {{ t("home.showcase.sheetHeading") }}
          </p>
          <p class="mt-3">{{ t("home.showcase.sheetBody1") }}</p>
          <p class="mt-3">
            <mark class="bg-highlight text-ink">{{ t("home.showcase.sheetHighlight") }}</mark>
          </p>
          <p class="mt-3">{{ t("home.showcase.sheetBody2") }}</p>
        </article>

        <article data-ui class="panel forced-colors:border bg-highlight text-ink" style="--g: 3">
          <h3 class="panel-title">{{ t("home.showcase.cardsTitle") }}</h3>
          <div class="mt-6 flex min-h-56 flex-col justify-between bg-surface p-5">
            <p class="font-display text-xl">{{ t("home.showcase.cardFront") }}</p>
            <p class="mt-6 text-sm text-ink-muted">{{ t("home.showcase.cardDue") }}</p>
          </div>
        </article>

        <article
          data-ui
          class="panel forced-colors:border bg-surface-muted text-ink"
          style="--g: 3"
        >
          <h3 class="panel-title">{{ t("home.showcase.quizTitle") }}</h3>
          <p class="mt-6">{{ t("home.showcase.quizQuestion") }}</p>
          <ul class="mt-4 flex flex-col gap-1.5">
            <li
              v-for="option in QUIZ"
              :key="option.key"
              class="flex items-baseline justify-between gap-3 px-4 py-2.5"
              :class="option.right ? 'bg-primary text-on-primary' : 'bg-surface'"
            >
              <span class="font-display text-xl">{{ t(`home.showcase.${option.key}`) }}</span>
              <span v-if="option.right" class="text-sm font-semibold">
                {{ t("home.showcase.quizRight") }}
              </span>
            </li>
          </ul>
          <p class="mt-3 text-sm text-ink-muted">{{ t("home.showcase.quizWhy") }}</p>
        </article>
      </div>
      <figcaption class="frame mt-5">{{ t("home.showcase.caption") }}</figcaption>
    </figure>
  </section>
</template>

<style scoped>
/* Bureau : bande pleine largeur, sans gouttière, panneaux de largeurs inégales. */
.band {
  display: flex;
  flex-direction: column;
}
.panel {
  padding: 1.5rem 1.25rem 2rem;
}
.panel-title {
  font-family: var(--font-display);
  font-size: var(--text-statement);
  line-height: 1.15;
}

@media (width >= 64rem) {
  .band {
    flex-direction: row;
    min-height: max(68svh, 34rem);
  }
  .panel {
    flex: var(--g) 1 0;
    /* Mêmes marges que le cadre de page aux deux bords de la bande. */
    padding: 2rem;
    transition: flex-grow 500ms var(--ease-out);
  }
  @media (hover: hover) and (pointer: fine) {
    .band:hover .panel:hover {
      flex-grow: 6;
    }
  }
}
</style>
