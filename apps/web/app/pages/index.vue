<script setup lang="ts">
// Accueil provisoire : le vrai parcours de dépôt arrive avec STU-034.
const { t } = useI18n();

useSeoMeta({
  title: () => t("home.metaTitle"),
  titleTemplate: "%s",
  description: () => t("home.metaDescription"),
});
</script>

<template>
  <section class="flex flex-col items-start gap-6 py-10">
    <h1 class="text-4xl font-semibold sm:text-6xl">{{ t("home.title") }}</h1>
    <p class="max-w-2xl text-lg text-ink-muted">{{ t("home.lead") }}</p>
    <!-- Une navigation : un vrai lien, avec l'apparence du bouton « accent ». -->
    <NuxtLinkLocale to="/connexion" :class="buttonClasses({ variant: 'accent', size: 'lg' })">
      {{ t("home.cta") }}
    </NuxtLinkLocale>
  </section>
</template>
