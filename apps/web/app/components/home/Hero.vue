<script setup lang="ts">
/**
 * Premier écran (STU-071, « Intercalaires ») : sur la bande de marque, le titre, une phrase et
 * l'action, puis une pile d'intercalaires. Chaque onglet mène à sa section, qui s'ouvre sur un
 * intercalaire de la même couleur. Le dernier, couleur papier, se confond avec la page : c'est
 * là que commence l'exercice à essayer.
 */
import type { TabToken } from "@studia/ui/tokens";

const { t } = useI18n();

const FOLDERS = computed<Array<{ hash: string; label: string; color: TabToken; offset: string }>>(
  () => [
    { hash: "#comment-ca-marche", label: t("app.nav.how"), color: "tab-mint", offset: "" },
    {
      hash: "#ce-que-tu-en-tires",
      label: t("app.nav.what"),
      color: "tab-blue",
      offset: "ml-[8%] sm:ml-[18%]",
    },
    {
      hash: "#parents",
      label: t("app.nav.parents"),
      color: "tab-apricot",
      offset: "ml-[16%] sm:ml-[44%]",
    },
    {
      hash: "#questions",
      label: t("app.nav.faq"),
      color: "tab-salmon",
      offset: "ml-[24%] sm:ml-[62%]",
    },
  ],
);
</script>

<template>
  <section
    class="overflow-x-clip bg-brand text-on-brand [--focus:var(--on-brand)]"
    aria-labelledby="accueil-titre"
  >
    <div class="frame flex flex-col items-center pt-10 text-center md:pt-16">
      <!-- Le texte complet reste celui du catalogue : l'espace entre les lignes est conservé. -->
      <h1 id="accueil-titre" class="lines text-display">
        <span class="line"
          ><span data-line style="--i: 0">{{ t("home.titleLine1") }}</span></span
        >
        {{ " " }}
        <span class="line"
          ><span data-line style="--i: 1">{{ t("home.titleLine2") }}</span></span
        >
      </h1>
      <p class="mt-6 max-w-[40ch] text-statement" data-enter style="--i: 0">
        {{ t("home.lead") }}
      </p>
      <div class="mt-8" data-enter style="--i: 1">
        <NuxtLinkLocale to="/connexion" :class="buttonClasses({ variant: 'accent', size: 'lg' })">
          {{ t("home.cta") }}
        </NuxtLinkLocale>
      </div>
    </div>

    <!-- Le classeur : chaque onglet est un lien vers sa section. -->
    <nav :aria-label="t('home.folders')" class="frame mt-14 md:mt-20" data-enter style="--i: 2">
      <ol role="list" class="folders">
        <li
          v-for="folder in FOLDERS"
          :key="folder.hash"
          class="folder text-on-tab [--focus:var(--on-tab)]"
          :style="{ '--c': `var(--${folder.color})` }"
        >
          <NuxtLinkLocale
            :to="{ path: '/', hash: folder.hash }"
            class="folder-tab"
            :class="folder.offset"
          >
            {{ folder.label }}
          </NuxtLinkLocale>
          <span class="folder-body" aria-hidden="true" />
        </li>
        <!-- Le dernier intercalaire, couleur papier, ouvre sur l'exercice juste en dessous. -->
        <li class="folder text-ink" style="--c: var(--paper)">
          <NuxtLinkLocale
            :to="{ path: '/', hash: '#essaie' }"
            class="folder-tab ml-auto sm:mr-[4%]"
          >
            {{ t("app.nav.try") }}
          </NuxtLinkLocale>
          <span class="folder-body folder-body--last" aria-hidden="true" />
        </li>
      </ol>
    </nav>
  </section>
</template>

<style scoped>
/* Chaque intercalaire chevauche le précédent : on voit un bandeau de chacun, et son onglet. */
.folder {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.folder + .folder {
  margin-top: -1.25rem;
}
.folder-tab {
  display: inline-flex;
  align-items: center;
  min-height: 2.75rem;
  padding: 0.25rem 1.25rem 0;
  border-radius: 1rem 1rem 0 0;
  background: var(--c);
  color: inherit;
  font-size: 1.0625rem;
  font-weight: 600;
  text-decoration: none;
  transition: padding-bottom 200ms var(--ease-out);
}
/* L'anneau se dessine dans l'onglet, en encre : il contraste avec chaque couleur d'onglet et le
   papier, alors qu'autour il tomberait sur la bande ou sur l'intercalaire voisin. */
.folder-tab:focus-visible {
  outline-color: currentColor;
  outline-offset: -5px;
}
.folder-body {
  display: block;
  width: 100%;
  height: 2.5rem;
  border-radius: 0 1rem 0 0;
  background: var(--c);
}
.folder-body--last {
  height: 2rem;
  border-radius: 0 1rem 0 0;
}
@media (width >= 40rem) {
  .folder-tab {
    min-width: 13rem;
    white-space: nowrap;
  }
}
@media (hover: hover) and (pointer: fine) {
  .folder-tab:hover {
    text-decoration-line: underline;
    text-underline-offset: 0.25em;
  }
}
@media (forced-colors: active) {
  .folder-tab,
  .folder-body {
    border: 1px solid CanvasText;
  }
}
</style>
