<script setup lang="ts">
/**
 * La pièce vivante de l'accueil (STU-069, restylée STU-071 comme l'écran « étape par étape » de
 * l'application) : on révèle les étapes une à une en choisissant la question qui y mène (mode
 * socratique). La révélation repose sur <details> : elle marche sans JavaScript, au clavier et
 * au lecteur d'écran. Chaque étape rappelle la méthode dans une note surlignée.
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
    class="copie flex flex-col gap-4 rounded-card bg-surface p-5 text-ink forced-colors:border md:p-8"
    :aria-label="t('home.copie.label')"
  >
    <!-- Annonce discrète de la progression : la question suivante apparaît sans bruit sinon. -->
    <p class="sr-only" role="status">
      {{ opened ? t("home.copie.progress", { n: opened, total: STEPS.length }) : "" }}
    </p>
    <p class="text-sm text-ink-muted">{{ t("home.copie.subject") }}</p>
    <p class="text-statement font-bold">{{ t("home.copie.exercise") }}</p>
    <!-- Barre de progression : décorative, la progression est annoncée par la ligne ci-dessus. -->
    <div class="flex gap-1" aria-hidden="true">
      <span
        v-for="n in STEPS"
        :key="n"
        class="h-2 flex-1 rounded-full"
        :class="n <= opened ? 'bg-ink' : 'bg-surface-muted'"
      />
    </div>
    <p class="text-ink-muted">{{ t("home.copie.hint") }}</p>

    <div class="flex flex-col gap-2">
      <details v-for="n in STEPS" :key="n" class="step" @toggle="onToggle">
        <summary class="step-question">{{ t(`home.copie.q${n}`) }}</summary>
        <div class="step-body flex flex-col gap-2 px-4 pt-2 pb-4">
          <p class="text-xl font-semibold tabular-nums">{{ t(`home.copie.line${n}`) }}</p>
          <p class="rounded-control bg-highlight px-3 py-2 text-ink">
            {{ t(`home.copie.note${n}`) }}
          </p>
        </div>
      </details>
      <p v-if="allOpen">
        <button type="button" class="step-question" @click="restart">
          {{ t("home.copie.restart") }}
        </button>
      </p>
    </div>
  </figure>
</template>

<style scoped>
.step {
  border-radius: var(--radius-control);
  background: var(--surface-muted);
}
@media (forced-colors: active) {
  .step,
  button.step-question {
    border: 1px solid CanvasText;
  }
}
.step[open] {
  background: var(--paper);
}
.step-question {
  display: flex;
  align-items: center;
  min-height: 3rem;
  padding: 0.5rem 1rem;
  border-radius: var(--radius-control);
  cursor: pointer;
  font-weight: 600;
  list-style: none;
}
button.step-question {
  width: 100%;
  background: var(--surface-muted);
  text-align: start;
}
.step-question::-webkit-details-marker {
  display: none;
}
summary.step-question::before {
  content: "→ " / "";
  margin-inline-end: 0.5rem;
}
.step[open] > summary.step-question {
  color: var(--ink-muted);
  font-weight: 500;
}
.step[open] > summary.step-question::before {
  content: "✓" / "";
}
@media (hover: hover) and (pointer: fine) {
  .step:not([open]) > summary.step-question:hover,
  button.step-question:hover {
    text-decoration-line: underline;
    text-underline-offset: 0.25em;
  }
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
</style>
