<script setup lang="ts">
/**
 * La pièce vivante de l'accueil (STU-069) : un exercice sur une copie à grands carreaux, dont on
 * révèle les étapes une à une en choisissant la question qui y mène (mode socratique). La
 * révélation repose sur <details> : elle marche sans JavaScript, au clavier et au lecteur d'écran.
 * La méthode s'écrit dans la marge, comme l'annotation d'un professeur.
 */
const { t } = useI18n();

const STEPS = [1, 2, 3] as const;
// Lecture par le DOM, dans l'ordre du document (un tableau de refs v-for ne le garantit pas).
const root = useTemplateRef<HTMLElement>("root");
const stepsInOrder = () => [...(root.value?.querySelectorAll("details") ?? [])];

// Nombre d'étapes ouvertes, suivi côté client : « Recommencer » n'existe qu'avec JavaScript.
const opened = ref(0);
const allOpen = computed(() => opened.value === STEPS.length);

function onToggle(event: Event) {
  const steps = stepsInOrder();
  // Refermer une étape referme les suivantes : elles seraient cachées mais encore ouvertes.
  const closed = steps.indexOf(event.target as HTMLDetailsElement);
  if (closed >= 0 && !steps[closed]?.open) {
    for (const step of steps.slice(closed + 1)) step.open = false;
  }
  opened.value = steps.filter((step) => step.open).length;
}

onMounted(() => {
  // Étapes ouvertes avant l'hydratation (clic pendant le chargement).
  opened.value = stepsInOrder().filter((step) => step.open).length;
});

function restart() {
  for (const step of stepsInOrder()) step.open = false;
  opened.value = 0;
  root.value?.querySelector("summary")?.focus();
}
</script>

<template>
  <figure
    ref="root"
    data-ui
    class="copie relative bg-surface py-8 text-ink"
    :aria-label="t('home.copie.label')"
  >
    <UiSeyes />
    <!-- Annonce discrète de la progression : la question suivante apparaît sans bruit sinon. -->
    <p class="sr-only" role="status">
      {{ opened ? t("home.copie.progress", { n: opened, total: STEPS.length }) : "" }}
    </p>
    <!-- Marge de la copie : un trait vertical, à l'endroit où le professeur écrit. -->
    <span class="copie-margin" aria-hidden="true" />

    <div class="relative">
      <div class="copie-row">
        <p class="copie-note text-ink-muted">{{ t("home.copie.subject") }}</p>
        <p class="copie-main font-display text-statement leading-8 font-semibold">
          {{ t("home.copie.exercise") }}
        </p>
      </div>
      <p class="copie-indent text-ink-muted">{{ t("home.copie.hint") }}</p>

      <div class="steps">
        <details v-for="n in STEPS" :key="n" class="step" @toggle="onToggle">
          <summary class="copie-indent step-question">{{ t(`home.copie.q${n}`) }}</summary>
          <div class="step-body copie-row">
            <p class="copie-note text-link">{{ t(`home.copie.note${n}`) }}</p>
            <p class="copie-main font-display text-xl leading-8">{{ t(`home.copie.line${n}`) }}</p>
          </div>
        </details>
        <p v-if="allOpen" class="copie-indent">
          <button type="button" class="step-question" @click="restart">
            {{ t("home.copie.restart") }}
          </button>
        </p>
      </div>
    </div>
  </figure>
</template>

<style scoped>
/* Une rangée de copie = 32 px (UiSeyes) : chaque ligne de texte tombe sur la réglure. */
.copie {
  --margin: 30%;
  min-height: 26rem;
  line-height: 2rem;
  overflow: hidden;
}
.copie-margin {
  position: absolute;
  inset-block: 0;
  left: var(--margin);
  width: 2px;
  background: var(--link);
  opacity: 0.6;
}
.copie-row {
  display: grid;
  grid-template-columns: var(--margin) 1fr;
}
.copie-note {
  grid-column: 1;
  padding-inline: 1rem 1.25rem;
  padding-top: 0.375rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
}
.copie-main {
  grid-column: 2;
  padding-inline: 1.25rem 1.5rem;
}
.copie-indent {
  padding-inline: calc(var(--margin) + 1.25rem) 1.5rem;
}
.step-question {
  display: block;
  cursor: pointer;
  font-weight: 600;
  color: var(--link);
  text-decoration-line: underline;
  text-decoration-thickness: 0.08em;
  text-underline-offset: 0.3em;
  list-style: none;
}
.step-question::-webkit-details-marker {
  display: none;
}
summary.step-question::before {
  content: "→ " / "";
}
.step[open] > summary.step-question {
  color: var(--ink);
  text-decoration-line: none;
}
.step[open] > summary.step-question::before {
  content: "";
}

/* Une seule question à la fois : celles qui suivent la première non ouverte restent cachées. */
.step:not([open]) ~ .step {
  display: none;
}
@media (prefers-reduced-motion: no-preference) {
  .step[open] .step-body {
    animation: step-in 420ms var(--ease-out);
  }
}
@keyframes step-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}

/* Téléphone : la marge se réduit, la note passe au-dessus de sa ligne. */
@media (width < 40rem) {
  .copie {
    --margin: 2rem;
  }
  .copie-row {
    grid-template-columns: var(--margin) 1fr;
  }
  .copie-note {
    grid-column: 2;
    padding-inline: 1.25rem 1.5rem;
  }
}
</style>
