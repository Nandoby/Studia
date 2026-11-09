<script setup lang="ts">
// Pied de page (STU-069) : champ inversé, colonnes en haut, le nom en pleine largeur en bas.
const { t } = useI18n();
const { preference } = useTheme();

const themeLabels = computed(() => ({
  system: t("theme.system"),
  light: t("theme.light"),
  dark: t("theme.dark"),
}));

const sections = computed(() => [
  { hash: "#comment-ca-marche", label: t("app.nav.how") },
  { hash: "#parents", label: t("app.nav.parents") },
  { hash: "#questions", label: t("app.nav.faq") },
]);

const year = new Date().getFullYear();
/** Nom de marque : non traduit, donc hors des catalogues i18n. */
const BRAND_NAME = "Studia";
</script>

<template>
  <!-- Champ inversé : l'anneau de focus prend la couleur du texte (contraste ≥ 3:1, 2.4.13). -->
  <footer class="overflow-x-clip bg-primary text-on-primary [--focus:var(--on-primary)]">
    <div class="frame grid grid-cols-12 gap-x-4 gap-y-10 pt-14 pb-6 md:gap-x-6 md:pt-20">
      <p class="col-span-12 max-w-[24ch] text-lg lg:col-span-4">{{ t("app.footer") }}</p>

      <nav :aria-label="t('app.footerNav')" class="col-span-6 lg:col-span-3">
        <ul class="flex flex-col gap-2">
          <li v-for="s in sections" :key="s.hash">
            <NuxtLinkLocale :to="{ path: '/', hash: s.hash }" class="nav-link">
              {{ s.label }}
            </NuxtLinkLocale>
          </li>
          <li>
            <NuxtLinkLocale to="/connexion" class="nav-link">
              {{ t("app.nav.signIn") }}
            </NuxtLinkLocale>
          </li>
        </ul>
      </nav>

      <div class="col-span-6 flex flex-col gap-2 lg:col-span-2">
        <p class="font-medium">{{ t("app.footerLocale") }}</p>
        <LocaleSwitcher />
      </div>

      <div class="col-span-12 flex flex-col items-start gap-2 lg:col-span-3">
        <p class="font-medium">{{ t("app.footerDisplay") }}</p>
        <UiThemeSwitch v-model="preference" :legend="t('theme.legend')" :labels="themeLabels" />
      </div>

      <!-- Le nom revient en pleine largeur : décoratif, déjà annoncé par le logo. -->
      <p class="wordmark col-span-12 mt-10 md:mt-20" aria-hidden="true">{{ BRAND_NAME }}</p>
      <p class="col-span-12 text-sm">{{ t("app.legal", { year }) }}</p>
    </div>
  </footer>
</template>

<style scoped>
.wordmark {
  font-family: var(--font-display);
  font-weight: 800;
  /* « Studia » ≈ 3,1 em de large : il remplit la largeur entre les marges, sans la dépasser. */
  font-size: min(calc((100vw - 2.5rem) / 3.15), 32rem);
  line-height: 0.78;
  letter-spacing: -0.045em;
  /* Le « S » déborde à gauche de sa boîte : on le ramène sur la marge. */
  text-indent: 0.02em;
  /* Repris par l'œil sans être lu : ni sélection ni débordement. */
  user-select: none;
  white-space: nowrap;
}
@media (width >= 48rem) {
  .wordmark {
    font-size: min(calc((100vw - 4rem) / 3.15), 32rem);
  }
}
</style>
