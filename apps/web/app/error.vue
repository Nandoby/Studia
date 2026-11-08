<script setup lang="ts">
import type { NuxtError } from "#app";

const props = defineProps<{ error: NuxtError }>();
useDocumentLocale();
useTheme();
const { t } = useI18n();
const localePath = useLocalePath();

const notFound = computed(() => props.error.statusCode === 404);
useSeoMeta({
  title: () => (notFound.value ? t("errors.notFoundTitle") : t("errors.genericTitle")),
  robots: "noindex",
});
</script>

<template>
  <NuxtLayout>
    <section class="flex flex-col items-start gap-4 py-10">
      <h1 class="text-4xl font-semibold">
        {{ notFound ? t("errors.notFoundTitle") : t("errors.genericTitle") }}
      </h1>
      <p class="text-lg text-ink-muted">
        {{ notFound ? t("errors.notFoundBody") : t("errors.genericBody") }}
      </p>
      <!-- Une navigation : un vrai lien (fonctionne sans JS), stylé en bouton. -->
      <a
        :href="localePath('/')"
        class="inline-flex min-h-11 items-center rounded-control border border-transparent bg-primary px-5 font-semibold text-on-primary no-underline hover:opacity-90"
        @click.prevent="clearError({ redirect: localePath('/') })"
      >
        {{ t("errors.backHome") }}
      </a>
    </section>
  </NuxtLayout>
</template>
