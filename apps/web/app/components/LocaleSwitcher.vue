<script setup lang="ts">
const { t, locale, locales } = useI18n();
const switchLocalePath = useSwitchLocalePath();

// Liens vers les autres langues : de vrais liens (crawlables, ouvrables dans un onglet).
// Le nom de chaque langue est écrit et prononcé dans sa propre langue (3.1.2) : pas d'aria-label
// dans la langue de la page, qui serait lu avec la mauvaise voix.
const others = computed(() => locales.value.filter((l) => l.code !== locale.value));
</script>

<template>
  <!-- Couleur héritée : le sélecteur se pose sur n'importe quel fond du design system. -->
  <ul :aria-label="t('locale.label')" class="flex flex-col gap-2">
    <li v-for="l in others" :key="l.code">
      <NuxtLink :to="switchLocalePath(l.code)" :hreflang="l.language" class="nav-link">
        <span :lang="l.language">{{ l.name }}</span>
      </NuxtLink>
    </li>
  </ul>
</template>
