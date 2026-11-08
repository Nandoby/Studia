<script setup lang="ts">
const { t } = useI18n();
const { preference } = useTheme();

const themeLabels = computed(() => ({
  system: t("theme.system"),
  light: t("theme.light"),
  dark: t("theme.dark"),
}));
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <a
      href="#contenu"
      class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary"
    >
      {{ t("app.skipToContent") }}
    </a>

    <header class="border-b border-border">
      <div class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-3">
        <NuxtLinkLocale to="/" class="rounded-control no-underline">
          <UiLogo :label="t('app.logoLabel')" />
        </NuxtLinkLocale>
        <div class="flex flex-wrap items-center gap-3">
          <nav :aria-label="t('app.mainNav')">
            <LocaleSwitcher />
          </nav>
          <UiThemeSwitch v-model="preference" :legend="t('theme.legend')" :labels="themeLabels" />
        </div>
      </div>
    </header>

    <!-- Cible du lien d'évitement : focus programmatique, sans anneau rogné par l'écran. -->
    <main
      id="contenu"
      tabindex="-1"
      class="mx-auto w-full max-w-5xl flex-1 px-4 py-10 focus:outline-none"
    >
      <slot />
    </main>

    <footer class="border-t border-border">
      <p class="mx-auto max-w-5xl px-4 py-6 text-sm text-ink-muted">{{ t("app.footer") }}</p>
    </footer>
  </div>
</template>
