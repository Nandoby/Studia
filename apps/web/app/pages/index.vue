<script setup lang="ts">
// Accueil (STU-069, direction « Cahier & encre ») : la copie, la méthode dans la marge.
// Le vrai parcours de dépôt arrivera avec STU-034.
const { t } = useI18n();

useSeoMeta({
  title: () => t("home.metaTitle"),
  titleTemplate: "%s",
  description: () => t("home.metaDescription"),
});
</script>

<template>
  <div>
    <HomeHero />
    <HomeStages />
    <HomeShowcase />
    <HomeParents />
    <HomeFaq />
    <HomeClose />
  </div>
</template>
