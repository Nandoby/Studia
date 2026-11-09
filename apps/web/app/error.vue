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
    <section class="frame grid grid-cols-12 gap-x-4 pt-10 pb-24 md:gap-x-6 md:pt-[10vh] md:pb-40">
      <div class="col-span-12 flex flex-col items-start gap-6 md:col-span-8 md:col-start-5">
        <h1 class="text-title">
          {{ notFound ? t("errors.notFoundTitle") : t("errors.genericTitle") }}
        </h1>
        <p class="text-statement">
          {{ notFound ? t("errors.notFoundBody") : t("errors.genericBody") }}
        </p>
        <!-- Une navigation : un vrai lien (fonctionne sans JS), stylé en bouton. -->
        <a
          :href="localePath('/')"
          :class="buttonClasses({ variant: 'primary' })"
          @click.prevent="clearError({ redirect: localePath('/') })"
        >
          {{ t("errors.backHome") }}
        </a>
      </div>
    </section>
  </NuxtLayout>
</template>
