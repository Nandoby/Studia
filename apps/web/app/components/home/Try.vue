<script setup lang="ts">
// « Essaie » (STU-071) : sous le dernier intercalaire, l'exercice qu'on résout étape par étape,
// tel qu'il apparaît dans l'application.
const { t } = useI18n();
</script>

<template>
  <section
    id="essaie"
    class="frame grid scroll-mt-8 grid-cols-12 gap-x-4 gap-y-10 pt-6 md:gap-x-6 lg:pt-10"
    aria-labelledby="essaie-titre"
  >
    <div class="col-span-12 flex flex-col gap-5 lg:col-span-5 lg:pt-6">
      <h2 id="essaie-titre" v-reveal class="max-w-[14ch] text-title">{{ t("home.try.title") }}</h2>
      <p v-reveal="1" class="max-w-[36ch] text-statement">{{ t("home.try.body") }}</p>
    </div>
    <HomeCopie v-reveal="2" class="col-span-12 lg:col-span-7" />
  </section>
</template>
