<script setup lang="ts">
// Questions fréquentes (STU-069, intercalaire STU-071) : réponses en texte suivi, sur deux
// colonnes, sans accordéon.
// Liste de définitions : la question est le terme, la réponse sa définition, sur la même ligne.
const { t } = useI18n();
const ITEMS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
</script>

<template>
  <section
    id="questions"
    class="frame grid scroll-mt-8 grid-cols-12 gap-x-4 gap-y-10 pt-24 md:gap-x-6 lg:pt-36"
    aria-labelledby="questions-titre"
  >
    <HomeDivider
      class="col-span-12"
      color="tab-salmon"
      heading-id="questions-titre"
      position="center"
    >
      <template #title>{{ t("home.faq.title") }}</template>
    </HomeDivider>
    <dl v-reveal="1" class="faq col-span-12 text-lg">
      <div v-for="n in ITEMS" :key="n" class="faq-item">
        <dt class="inline font-semibold">{{ t(`home.faq.q${n}`) }}</dt>
        {{ " " }}
        <dd class="inline">{{ t(`home.faq.a${n}`) }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.faq-item {
  break-inside: avoid;
  margin-bottom: 1.25rem;
  line-height: 1.55;
}
@media (width >= 64rem) {
  .faq {
    columns: 2;
    column-gap: 3.5rem;
  }
}
</style>
