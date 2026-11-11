<script setup lang="ts">
// Accueil (STU-071, direction « Intercalaires ») : le classeur, puis une section par onglet.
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
    <HomeTry />
    <HomeStages />
    <HomeShowcase />
    <HomeParents />
    <HomeFaq />
    <HomeClose />
  </div>
</template>
