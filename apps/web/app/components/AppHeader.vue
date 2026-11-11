<script setup lang="ts">
// Barre de marque (STU-071) : logo, liens vers les sections, une action en jaune. Elle se
// prolonge dans le premier écran de l'accueil, sur la même bande vert bouteille.
const { t } = useI18n();
const { user } = useCurrentUser();

const sections = computed(() => [
  { hash: "#comment-ca-marche", label: t("app.nav.how") },
  { hash: "#ce-que-tu-en-tires", label: t("app.nav.what") },
  { hash: "#parents", label: t("app.nav.parents") },
  { hash: "#questions", label: t("app.nav.faq") },
]);
</script>

<template>
  <header class="bg-brand text-on-brand [--focus:var(--on-brand)]">
    <div class="frame grid grid-cols-12 items-center gap-x-4 py-4 md:gap-x-6 md:py-5">
      <NuxtLinkLocale
        to="/"
        class="col-span-6 justify-self-start text-on-brand no-underline md:col-span-4"
      >
        <UiLogo :label="t('app.logoLabel')" />
      </NuxtLinkLocale>
      <nav
        :aria-label="t('app.mainNav')"
        class="col-span-6 flex items-center justify-end gap-6 md:col-span-8 lg:justify-between"
      >
        <ul class="hidden gap-6 lg:flex">
          <li v-for="s in sections" :key="s.hash">
            <NuxtLinkLocale :to="{ path: '/', hash: s.hash }" class="nav-link">
              {{ s.label }}
            </NuxtLinkLocale>
          </li>
        </ul>
        <NuxtLinkLocale
          :to="user ? '/espace' : '/connexion'"
          :class="[buttonClasses({ variant: 'accent', size: 'sm' }), 'whitespace-nowrap']"
        >
          {{ user ? t("app.nav.space") : t("app.nav.signIn") }}
        </NuxtLinkLocale>
      </nav>
    </div>
  </header>
</template>
