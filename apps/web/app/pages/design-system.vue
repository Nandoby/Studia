<script setup lang="ts">
import { COLOR_TOKENS } from "@studia/ui/tokens";

// Vitrine interne du design system (revue visuelle et a11y) : non indexée.
const { t } = useI18n();
useSeoMeta({ title: () => t("designSystem.metaTitle"), robots: "noindex, nofollow" });

const email = ref("");
</script>

<template>
  <div class="frame flex flex-col gap-12 py-10">
    <header class="flex flex-col gap-3">
      <h1 class="text-4xl font-semibold">{{ t("designSystem.title") }}</h1>
      <p class="text-lg text-ink-muted">{{ t("designSystem.lead") }}</p>
    </header>

    <section class="flex flex-col gap-4" aria-labelledby="ds-colors">
      <h2 id="ds-colors" class="text-2xl font-semibold">{{ t("designSystem.colors") }}</h2>
      <ul class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <li v-for="token in COLOR_TOKENS" :key="token" class="flex items-center gap-3">
          <span
            class="size-10 shrink-0 rounded-control border border-border"
            :style="{ background: `var(--${token})` }"
            aria-hidden="true"
          />
          <code class="text-sm">{{ token }}</code>
        </li>
      </ul>
    </section>

    <section class="flex flex-col gap-4" aria-labelledby="ds-type">
      <h2 id="ds-type" class="text-2xl font-semibold">{{ t("designSystem.typography") }}</h2>
      <p class="font-display text-5xl font-semibold">{{ t("designSystem.displaySample") }}</p>
      <p class="max-w-2xl text-lg">{{ t("designSystem.bodySample") }}</p>
      <p>
        <mark class="rounded-sm bg-highlight px-1 text-ink">{{
          t("designSystem.highlightSample")
        }}</mark>
      </p>
      <p>
        <NuxtLinkLocale to="/">{{ t("designSystem.linkSample") }}</NuxtLinkLocale>
      </p>
    </section>

    <section class="flex flex-col gap-6" aria-labelledby="ds-components">
      <h2 id="ds-components" class="text-2xl font-semibold">{{ t("designSystem.components") }}</h2>
      <div class="flex flex-wrap gap-3">
        <UiButton>{{ t("designSystem.buttons.primary") }}</UiButton>
        <UiButton variant="accent">{{ t("designSystem.buttons.accent") }}</UiButton>
        <UiButton variant="secondary">{{ t("designSystem.buttons.secondary") }}</UiButton>
        <UiButton variant="ghost">{{ t("designSystem.buttons.ghost") }}</UiButton>
        <UiButton loading>{{ t("designSystem.buttons.loading") }}</UiButton>
      </div>
      <div class="grid max-w-xl gap-6">
        <UiTextField
          v-model="email"
          type="email"
          autocomplete="email"
          required
          :required-label="t('form.required')"
          :label="t('designSystem.field.label')"
          :hint="t('designSystem.field.hint')"
        />
        <UiTextField
          model-value="parent@"
          type="email"
          :label="t('designSystem.field.label')"
          :error="t('designSystem.field.error')"
        />
      </div>
      <UiCard class="max-w-xl">
        <h3 class="mb-2 text-xl font-semibold">{{ t("designSystem.card.title") }}</h3>
        <p class="text-ink-muted">{{ t("designSystem.card.body") }}</p>
      </UiCard>
    </section>
  </div>
</template>
