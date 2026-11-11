<script setup lang="ts">
// Fin de page (STU-069, STU-071) : l'idée revient sur un champ jaune, avec une seule action.
const { t } = useI18n();
</script>

<template>
  <section
    class="mt-24 bg-accent text-on-accent [--focus:var(--on-accent)] lg:mt-36"
    aria-labelledby="fin-titre"
  >
    <div
      class="frame grid min-h-[60svh] grid-cols-12 content-between gap-x-4 gap-y-16 py-16 md:gap-x-6 md:py-24"
    >
      <h2 id="fin-titre" v-reveal class="col-span-12 text-display">
        {{ t("home.close.titleLine1") }}<br />{{ t("home.close.titleLine2") }}
      </h2>
      <p v-reveal="1" class="col-span-12 max-w-[30ch] text-statement lg:col-span-6 lg:self-end">
        {{ t("home.close.body") }}
      </p>
      <div v-reveal="2" class="col-span-12 sm:col-span-6 lg:col-span-3 lg:col-start-10 lg:self-end">
        <NuxtLinkLocale
          to="/connexion"
          :class="buttonClasses({ variant: 'brand', size: 'lg', block: true })"
        >
          {{ t("home.close.cta") }}
        </NuxtLinkLocale>
      </div>
    </div>
  </section>
</template>
