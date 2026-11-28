<script setup lang="ts">
// Fiche de révision tirée d'un cours déposé (STU-027, ADR-0014). Tout le texte vient du modèle,
// d'après un document de l'élève : données non fiables, rendues par UiMarkdown (HTML échappé, ni
// lien ni image, DOMPurify). Leçon : chaque point montre, à la demande, le passage du cours qui
// l'appuie. Exercices : la méthode, puis un exemple résolu à essayer avant de voir la correction.
import { DocumentFigures, NotesDetail, type DocumentFigure, type NotePoint } from "@studia/schemas";

definePageMeta({
  middleware: [
    "auth",
    () => {
      const { user } = useCurrentUser();
      if (user.value && user.value.access !== "full") return navigateTo(useLocalePath()("/espace"));
    },
  ],
});

const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();

const detail = ref<NotesDetail | null>(null);
const state = ref<
  "loading" | "preparing" | "slow" | "ready" | "failed" | "missing" | "unreachable"
>("loading");

const notes = computed(() => detail.value?.notes ?? null);
const heading = computed(
  () =>
    notes.value?.title ??
    (detail.value?.document
      ? t("notes.titleFor", { title: detail.value.document.title })
      : t("notes.title")),
);
useSeoMeta({ title: () => heading.value, robots: "noindex" });

// --- Chargement : la fiche est relue tant qu'elle est en préparation (comme le quiz).
let polls = 0;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
/** Page quittée : une lecture encore en vol ne touche plus à rien. */
let left = false;
/** Lectures en échec de suite : une coupure passagère n'interrompt pas l'attente. */
let misses = 0;
const MAX_CONSECUTIVE_MISSES = 3;

async function load() {
  pollTimer = undefined;
  try {
    const id = encodeURIComponent(String(route.params.id));
    const fetched = NotesDetail.parse(await $fetch(`/v1/notes/${id}`));
    if (left) return;
    misses = 0;
    detail.value = fetched;
    if (fetched.status === "succeeded" && fetched.notes) {
      void loadFigures(fetched);
      state.value = "ready";
      await nextTick();
      document.getElementById("fiche")?.focus();
    } else if (fetched.status === "queued" || fetched.status === "running") {
      if (++polls >= NOTES_POLL_MAX) state.value = "slow";
      else {
        state.value = "preparing";
        pollTimer = setTimeout(() => void load(), NOTES_POLL_MS);
      }
    } else {
      state.value = "failed";
    }
  } catch (err) {
    if (left) return;
    const status = httpStatusOf(err);
    if (status === 401) return navigateTo(localePath("/connexion"));
    if (status === 404) state.value = "missing";
    // Pendant la préparation, une coupure passagère (réseau mobile, 502) ne change rien à l'écran.
    else if (state.value === "preparing" && ++misses < MAX_CONSECUTIVE_MISSES) {
      pollTimer = setTimeout(() => void load(), NOTES_POLL_MS);
    } else state.value = "unreachable";
  }
}
function retry() {
  polls = 0;
  misses = 0;
  state.value = "loading";
  void load();
}
// Côté navigateur seulement : la fiche n'entre pas dans le HTML rendu par le serveur.
onMounted(load);
onBeforeUnmount(() => {
  left = true;
  clearTimeout(pollTimer);
});

const distress = computed(() => state.value === "failed" && detail.value?.error === "distress");
const failureText = computed(() => t(`notes.failed.${notesFailureOf(detail.value?.error)}`));

const lesson = computed(() => (notes.value?.kind === "lesson" ? notes.value : null));
const practice = computed(() => (notes.value?.kind === "practice" ? notes.value : null));

/** Le numéro de page n'a d'intérêt que si le cours en a plusieurs. */
const severalPages = computed(() => {
  const l = lesson.value;
  if (!l) return false;
  return [...l.sections.flatMap((s) => s.points), ...l.essentials].some((p) => p.source.page > 0);
});
// --- Illustrations du cours citées par la fiche (STU-101) : vérifiées par le worker (même page
// que le passage, jamais une décoration). Cours supprimé depuis, ou erreur : la fiche reste, sans.
const figures = ref<ReadonlyMap<number, DocumentFigure>>(new Map());
async function loadFigures(fetched: NotesDetail) {
  const doc = fetched.document;
  const cited =
    fetched.notes?.kind === "lesson" &&
    fetched.notes.sections.some((s) => s.points.some((p) => p.figure !== null));
  if (!doc || !cited) return;
  try {
    const list = DocumentFigures.parse(await $fetch(`/v1/documents/${doc.id}/figures`)).figures;
    if (!left) figures.value = new Map(list.map((f) => [f.index, f]));
  } catch {
    // Sans les illustrations : la fiche se lit quand même.
  }
}
/** L'illustration d'un point, s'il en cite une et qu'elle est encore là (0 ou 1 élément). */
const figuresOf = (p: NotePoint): DocumentFigure[] => {
  const figure = p.figure === null ? undefined : figures.value.get(p.figure);
  return figure ? [figure] : [];
};

const sourceLabel = (p: NotePoint) =>
  severalPages.value ? t("notes.sourcePage", { n: p.source.page + 1 }) : t("notes.source");

/** Exemple résolu : l'élève essaie d'abord, la correction ne s'affiche qu'à sa demande. */
const solutionShown = ref(false);
async function showSolution() {
  solutionShown.value = true;
  await nextTick();
  document.getElementById("correction")?.focus();
}

const backLink = computed(() =>
  detail.value?.document
    ? { to: `/documents/${detail.value.document.id}`, label: t("notes.backToCourse") }
    : { to: "/documents", label: t("notes.backToDocuments") },
);
</script>

<template>
  <section class="frame grid grid-cols-12 gap-x-4 pt-10 pb-24 md:gap-x-6 md:pt-[8vh] md:pb-40">
    <div class="col-span-12 flex flex-col gap-8 lg:col-span-8 lg:col-start-3">
      <NuxtLinkLocale :to="backLink.to" class="self-start font-medium text-ink underline">
        {{ backLink.label }}
      </NuxtLinkLocale>

      <!-- Un seul bloc pour le chargement et la préparation : l'état n'est annoncé qu'une fois. -->
      <div v-if="state === 'loading' || state === 'preparing'" class="flex flex-col gap-3">
        <h1 class="text-title break-words">{{ heading }}</h1>
        <p role="status" class="text-statement">{{ t("notes.preparing") }}</p>
        <p v-if="state === 'preparing'" class="max-w-[48ch] text-ink-muted">
          {{ t("notes.preparingHint") }}
        </p>
      </div>
      <div v-else-if="state === 'missing'" class="flex flex-col gap-3">
        <h1 class="text-title">{{ t("notes.title") }}</h1>
        <p class="text-statement">{{ t("notes.notFound") }}</p>
      </div>
      <div
        v-else-if="state === 'unreachable' || state === 'slow'"
        class="flex flex-col items-start gap-3"
      >
        <h1 class="text-title break-words">{{ heading }}</h1>
        <p v-if="state === 'slow'" role="alert" class="max-w-[48ch] text-statement">
          {{ t("notes.slow") }}
        </p>
        <p v-else role="alert" class="font-medium text-danger">{{ t("notes.loadError") }}</p>
        <UiButton variant="secondary" @click="retry">{{ t("notes.retry") }}</UiButton>
      </div>
      <div v-else-if="state === 'failed'" class="flex flex-col gap-4">
        <h1 class="text-title break-words">{{ heading }}</h1>
        <StudyHelpLines v-if="distress" />
        <p v-else role="alert" class="max-w-[52ch] font-medium text-danger">{{ failureText }}</p>
      </div>

      <article v-else-if="notes" class="flex flex-col gap-10">
        <!-- En-tête façon intercalaire : l'onglet dit le genre de fiche. -->
        <header class="flex flex-col">
          <p
            class="inline-flex items-center gap-2 self-start rounded-tab px-4 py-2 text-sm font-semibold text-on-tab forced-colors:border"
            :class="notes.kind === 'lesson' ? 'bg-tab-mint' : 'bg-tab-apricot'"
          >
            <StudyNoteIcon :name="notes.kind === 'lesson' ? 'definition' : 'rule'" />
            {{ t(notes.kind === "lesson" ? "notes.kindLesson" : "notes.kindPractice") }}
          </p>
          <div
            class="flex flex-col gap-2 rounded-card rounded-tl-none bg-surface px-5 py-6 forced-colors:border md:px-8"
          >
            <h1 id="fiche" tabindex="-1" class="text-title break-words focus:outline-none">
              {{ notes.title }}
            </h1>
            <p v-if="notes.objective" class="text-ink-muted" data-testid="objectif">
              {{ t("notes.objective", { objective: notes.objective }) }}
            </p>
          </div>
        </header>

        <!-- Fiche de cours : l'essentiel d'abord, puis les parties dans l'ordre du cours. -->
        <template v-if="lesson">
          <section
            v-if="lesson.essentials.length"
            aria-labelledby="essentiel"
            class="flex flex-col gap-4 rounded-card bg-highlight px-5 py-6 forced-colors:border md:px-8"
          >
            <h2 id="essentiel" class="flex items-center gap-2 text-statement text-ink">
              <StudyNoteIcon name="star" />
              {{ t("notes.essentials") }}
            </h2>
            <ol class="flex flex-col gap-3">
              <li
                v-for="(point, index) in lesson.essentials"
                :key="index"
                class="flex items-start gap-3 text-lg text-ink"
              >
                <span
                  aria-hidden="true"
                  class="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-primary text-sm font-semibold text-on-primary"
                >
                  {{ index + 1 }}
                </span>
                <UiMarkdown :source="point.text" />
              </li>
            </ol>
          </section>

          <section
            v-for="(section, s) in lesson.sections"
            :key="s"
            :aria-labelledby="`partie-${s}`"
            class="flex flex-col gap-4"
          >
            <h2 :id="`partie-${s}`" class="flex items-baseline gap-3 text-statement break-words">
              <span aria-hidden="true" class="text-ink-muted">{{ s + 1 }}.</span>
              {{ section.title }}
            </h2>
            <ul class="flex flex-col gap-3">
              <li
                v-for="(point, p) in section.points"
                :key="p"
                class="flex flex-col gap-3 rounded-card border-l-8 bg-surface px-5 py-4 forced-colors:border"
                :class="POINT_STYLE[point.type].edge"
              >
                <div class="flex flex-wrap items-center gap-3">
                  <span
                    class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold text-on-tab"
                    :class="POINT_STYLE[point.type].tab"
                  >
                    <StudyNoteIcon :name="POINT_STYLE[point.type].icon" />
                    {{ t(`notes.point.${point.type}`) }}
                  </span>
                  <span
                    v-if="point.type === 'definition' && point.term"
                    class="text-lg font-semibold text-ink break-words"
                  >
                    {{ point.term }}
                  </span>
                </div>
                <UiMarkdown :source="point.text" class="text-lg text-ink" />
                <template v-if="detail?.document">
                  <StudyCourseFigure
                    v-for="figure in figuresOf(point)"
                    :key="figure.index"
                    :document-id="detail.document.id"
                    :figure="figure"
                  />
                </template>
                <details>
                  <summary class="cursor-pointer text-sm font-medium text-link underline">
                    {{ sourceLabel(point) }}
                  </summary>
                  <blockquote class="mt-2 border-l-4 border-border-strong pl-3 text-ink-muted">
                    <UiMarkdown :source="point.source.quote" />
                  </blockquote>
                </details>
              </li>
            </ul>
          </section>
        </template>

        <!-- Fiche méthode : les étapes, un exemple à essayer, puis les pièges. -->
        <template v-else-if="practice">
          <section aria-labelledby="methode" class="flex flex-col gap-4">
            <h2 id="methode" class="text-statement">{{ t("notes.method") }}</h2>
            <ol class="flex flex-col">
              <li
                v-for="(step, index) in practice.steps"
                :key="index"
                class="relative flex gap-4 pb-5 last:pb-0"
              >
                <!-- Fil qui relie les étapes : décoratif. -->
                <span
                  v-if="index < practice.steps.length - 1"
                  aria-hidden="true"
                  class="absolute top-9 bottom-0 left-[1.125rem] w-0.5 bg-border-strong"
                />
                <span
                  aria-hidden="true"
                  class="relative grid size-9 shrink-0 place-items-center rounded-full bg-primary font-semibold text-on-primary"
                >
                  {{ index + 1 }}
                </span>
                <UiMarkdown :source="step.text" class="pt-1 text-lg text-ink" />
              </li>
            </ol>
          </section>

          <section
            v-if="practice.example"
            aria-labelledby="exemple"
            class="flex flex-col gap-4 rounded-card border-l-8 border-tab-pink bg-surface px-5 py-6 forced-colors:border md:px-8"
          >
            <h2 id="exemple" class="flex items-center gap-2 text-statement">
              <StudyNoteIcon name="example" />
              {{ t("notes.example") }}
            </h2>
            <UiMarkdown :source="practice.example.statement" class="text-lg text-ink" />
            <template v-if="!solutionShown">
              <p class="text-ink-muted">{{ t("notes.tryFirst") }}</p>
              <UiButton variant="secondary" class="self-start" @click="showSolution">
                {{ t("notes.showSolution") }}
              </UiButton>
            </template>
            <div
              v-else
              id="correction"
              tabindex="-1"
              role="group"
              :aria-label="t('notes.solution')"
              class="flex flex-col gap-3 focus:outline-none"
            >
              <ol class="flex list-decimal flex-col gap-2 pl-6">
                <li
                  v-for="(line, index) in practice.example.steps"
                  :key="index"
                  class="text-lg text-ink"
                >
                  <UiMarkdown :source="line" />
                </li>
              </ol>
              <div
                class="flex flex-wrap items-center gap-x-2 self-start rounded-card bg-highlight px-4 py-2 font-medium text-ink"
              >
                <StudyNoteIcon name="check" />
                <span>{{ t("notes.answer") }}</span>
                <UiMarkdown :source="practice.example.answer" />
              </div>
            </div>
          </section>

          <section
            v-if="practice.pitfalls.length"
            aria-labelledby="pieges"
            class="flex flex-col gap-4"
          >
            <h2 id="pieges" class="text-statement">{{ t("notes.pitfalls") }}</h2>
            <ul class="flex flex-col gap-3">
              <li
                v-for="(pitfall, index) in practice.pitfalls"
                :key="index"
                class="flex items-start gap-3 rounded-card bg-surface px-5 py-4 text-ink forced-colors:border"
              >
                <span
                  aria-hidden="true"
                  class="grid size-8 shrink-0 place-items-center rounded-full bg-tab-salmon text-on-tab"
                >
                  <StudyNoteIcon name="warning" />
                </span>
                <UiMarkdown :source="pitfall" class="pt-1" />
              </li>
            </ul>
          </section>
        </template>

        <NuxtLinkLocale
          :to="backLink.to"
          :class="buttonClasses({ variant: 'secondary', size: 'lg' })"
          class="self-start"
        >
          {{ backLink.label }}
        </NuxtLinkLocale>
      </article>
    </div>
  </section>
</template>
