<script setup lang="ts">
const { t } = useI18n();
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <a
      href="#contenu"
      class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:border focus:border-transparent focus:bg-accent focus:px-4 focus:py-2 focus:text-on-accent focus:[--focus:var(--accent)]"
    >
      {{ t("app.skipToContent") }}
    </a>

    <AppHeader />

    <!-- Cible du lien d'évitement : focus programmatique, sans anneau rogné par l'écran. -->
    <main id="contenu" tabindex="-1" class="w-full flex-1 focus:outline-none">
      <slot />
    </main>

    <AppFooter />
  </div>
</template>
