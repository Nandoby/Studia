<script setup lang="ts">
// Premier écran (STU-069) : « Narrow talk, wide headline ». Le titre part de l'axe (un tiers de
// la largeur), la phrase et l'action tiennent dans la marge, la copie vivante est le visuel.
const { t } = useI18n();
</script>

<template>
  <section
    class="frame grid grid-cols-12 gap-x-4 gap-y-8 pt-6 lg:gap-x-6 lg:gap-y-16 lg:pt-[8vh]"
    aria-labelledby="accueil-titre"
  >
    <!-- Le texte complet reste celui du catalogue : l'espace entre les lignes est conservé. -->
    <h1
      id="accueil-titre"
      class="lines col-span-12 text-display lg:col-span-8 lg:col-start-5 lg:row-start-1"
    >
      <span class="line"
        ><span data-line style="--i: 0">{{ t("home.titleLine1") }}</span></span
      >
      {{ " " }}
      <span class="line"
        ><span data-line style="--i: 1">{{ t("home.titleLine2") }}</span></span
      >
    </h1>

    <div
      class="col-span-12 flex flex-col items-start gap-6 lg:col-span-4 lg:row-start-1 lg:self-end lg:pb-3"
    >
      <p class="max-w-[26ch] text-statement" data-enter style="--i: 0">{{ t("home.lead") }}</p>
      <div data-enter style="--i: 1">
        <NuxtLinkLocale to="/connexion" :class="buttonClasses({ variant: 'accent', size: 'lg' })">
          {{ t("home.cta") }}
        </NuxtLinkLocale>
      </div>
    </div>

    <div class="relative col-span-12 mt-16 lg:col-span-8 lg:col-start-5 lg:mt-10">
      <!-- Le chiffre-clé chevauche le coin de la copie. -->
      <p
        class="relative z-10 flex w-[60%] flex-col gap-1 bg-accent px-5 py-4 text-on-accent sm:w-[17rem] lg:absolute lg:top-0 lg:left-0 lg:-translate-y-1/2"
        data-enter
        style="--i: 2"
      >
        <span class="font-display text-title font-extrabold">{{ t("home.figure") }}</span>
        <span class="font-medium">{{ t("home.figureText") }}</span>
      </p>
      <HomeCopie class="-mt-8 pt-14 lg:mt-0 lg:pt-28" data-enter style="--i: 3" />
    </div>
  </section>
</template>
