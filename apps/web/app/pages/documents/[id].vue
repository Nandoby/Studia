<script setup lang="ts">
// Texte lu dans un document déposé (STU-018) : ce que l'application a compris de la photo, page
// par page. Ce texte vient du modèle, d'après un fichier de l'élève : donnée non fiable, rendue
// par UiMarkdown (HTML échappé, ni lien ni image, DOMPurify).
import {
  CreateGenerationResponse,
  DocumentFigures,
  DocumentPages,
  DocumentSummary,
  type DocumentFigure,
} from "@studia/schemas";

definePageMeta({
  middleware: [
    "auth",
    () => {
      const { user } = useCurrentUser();
      if (user.value && user.value.access !== "full") return navigateTo(useLocalePath()("/espace"));
    },
  ],
});

const { t, locale } = useI18n();
const localePath = useLocalePath();
const route = useRoute();

const summary = ref<DocumentSummary | null>(null);
const pages = ref<DocumentPages["pages"]>([]);
const state = ref<"loading" | "ready" | "missing" | "failed">("loading");

useSeoMeta({
  title: () => summary.value?.title ?? t("documents.text.metaTitle"),
  robots: "noindex",
});

async function load() {
  state.value = "loading";
  const id = String(route.params.id);
  try {
    const doc = DocumentSummary.parse(await $fetch(`/v1/documents/${encodeURIComponent(id)}`));
    summary.value = doc;
    pages.value =
      doc.reading === "ready"
        ? DocumentPages.parse(await $fetch(`/v1/documents/${doc.id}/pages`)).pages
        : [];
    state.value = "ready";
    if (doc.kind === "image" && doc.reading === "ready") void loadFigures(doc.id);
  } catch (err) {
    const status = httpStatusOf(err);
    if (status === 401) return navigateTo(localePath("/connexion"));
    state.value = status === 404 ? "missing" : "failed";
  }
}
// Côté navigateur seulement : le texte du cours n'entre pas dans le HTML rendu par le serveur.
onMounted(load);

// --- Photo du cours (STU-098) : servie par l'API une fois lue (copie sans métadonnées). Une
// photo introuvable ou pas encore prête est simplement masquée : le texte lu reste là.
const photoUrl = computed(() =>
  summary.value?.kind === "image" && summary.value.reading === "ready"
    ? `/v1/documents/${summary.value.id}/file`
    : null,
);
const photoBroken = ref(false);

// --- Illustrations du cours (STU-101) : montrées sous le texte de leur page, hors décorations
// (elles restent visibles sur la photo). Elles ne sont qu'un plus : une erreur les masque.
const figures = ref<DocumentFigure[]>([]);
async function loadFigures(id: string) {
  try {
    figures.value = DocumentFigures.parse(await $fetch(`/v1/documents/${id}/figures`)).figures;
  } catch {
    figures.value = [];
  }
}
const figuresOf = (page: number) => figures.value.filter((f) => f.page === page && !f.decorative);

/** Lecture pas finie, ou en échec : la même phrase que dans la liste. */
const readingText = computed(() => {
  const doc = summary.value;
  if (!doc || doc.reading === "ready") return "";
  return doc.reading === "failed"
    ? t(`documents.reading.failed.${doc.readingError ?? "unavailable"}`)
    : t(`documents.reading.${doc.reading}`);
});

// --- Quiz (STU-030) ou fiche de révision (STU-027) sur ce cours : un crédit chacun, puis leur
// page suit la préparation.
type Start = "quiz" | "notes";
const PAGES: Record<Start, string> = { quiz: "/quiz", notes: "/fiche" };
const starting = ref<Start | null>(null);
const startError = ref<{ type: Start; code: QuizStartError } | null>(null);
async function start(type: Start) {
  if (!summary.value || starting.value) return;
  starting.value = type;
  startError.value = null;
  try {
    const { generationId } = CreateGenerationResponse.parse(
      await $fetch("/v1/generations", {
        method: "POST",
        // La langue de l'interface : celle des consignes et des explications.
        body: { type, documentId: summary.value.id, locale: locale.value },
      }),
    );
    await navigateTo(localePath(`${PAGES[type]}/${generationId}`));
  } catch (err) {
    const status = httpStatusOf(err);
    if (status === 401) return navigateTo(localePath("/connexion"));
    if (status === 403) return navigateTo(localePath("/espace"));
    // Mêmes codes pour les deux : le message est celui du bouton utilisé.
    startError.value = { type, code: quizStartErrorOf(apiErrorCode(err)) };
  } finally {
    starting.value = null;
  }
}
</script>

<template>
  <section class="frame grid grid-cols-12 gap-x-4 pt-10 pb-24 md:gap-x-6 md:pt-[8vh] md:pb-40">
    <div class="col-span-12 flex flex-col gap-8 lg:col-span-8 lg:col-start-3">
      <NuxtLinkLocale to="/documents" class="self-start font-medium text-ink underline">
        {{ t("documents.text.back") }}
      </NuxtLinkLocale>

      <p v-if="state === 'loading'" role="status" class="text-ink-muted">
        {{ t("documents.text.loading") }}
      </p>
      <p v-else-if="state === 'missing'" class="text-statement">
        {{ t("documents.text.notFound") }}
      </p>
      <div v-else-if="state === 'failed'" class="flex flex-col items-start gap-3">
        <p class="font-medium text-danger">{{ t("documents.text.loadError") }}</p>
        <UiButton variant="secondary" @click="load">{{ t("documents.text.retry") }}</UiButton>
      </div>

      <template v-else-if="summary">
        <header class="flex flex-col gap-4">
          <h1 class="text-title break-words">{{ summary.title }}</h1>
          <p
            v-if="summary.reading !== 'ready'"
            class="max-w-[48ch]"
            :class="summary.reading === 'failed' ? 'font-medium text-danger' : 'text-ink-muted'"
          >
            {{ readingText }}
          </p>
          <p v-else class="max-w-[48ch] text-ink-muted">{{ t("documents.text.lead") }}</p>
        </header>

        <div v-if="summary.reading === 'ready'" class="flex flex-col items-start gap-2">
          <div class="flex flex-wrap gap-3">
            <UiButton
              size="lg"
              :loading="starting === 'notes'"
              :disabled="starting === 'quiz'"
              @click="start('notes')"
            >
              {{ t("notes.start") }}
            </UiButton>
            <UiButton
              size="lg"
              variant="secondary"
              :loading="starting === 'quiz'"
              :disabled="starting === 'notes'"
              @click="start('quiz')"
            >
              {{ t("quiz.start") }}
            </UiButton>
          </div>
          <p class="text-sm text-ink-muted">{{ t("notes.startHint") }}</p>
          <p role="alert" class="font-medium text-danger">
            {{
              startError
                ? t(
                    `${startError.type === "notes" ? "notes" : "quiz"}.startErrors.${startError.code}`,
                  )
                : ""
            }}
          </p>
        </div>

        <figure
          v-if="photoUrl && !photoBroken"
          class="flex flex-col gap-3 rounded-card bg-surface p-3 forced-colors:border md:p-4"
        >
          <a :href="photoUrl" target="_blank" rel="noopener" class="block">
            <img
              :src="photoUrl"
              :alt="t('documents.photo.alt', { title: summary.title })"
              loading="lazy"
              decoding="async"
              class="max-h-[70vh] w-full rounded-card object-contain"
              data-testid="photo"
              @error="photoBroken = true"
            />
          </a>
          <figcaption class="px-2 text-sm text-ink-muted">
            {{ t("documents.photo.caption") }}
          </figcaption>
        </figure>

        <article
          v-for="page in pages"
          :key="page.index"
          class="flex flex-col gap-4 rounded-card bg-surface px-5 py-6 forced-colors:border md:px-8"
          :aria-label="t('documents.text.page', { n: page.index + 1 })"
        >
          <p v-if="pages.length > 1" class="text-sm text-ink-muted">
            {{ t("documents.text.page", { n: page.index + 1 }) }}
          </p>
          <UiMarkdown :source="demoteHeadings(page.text)" class="page-text text-lg text-ink" />
          <section
            v-if="figuresOf(page.index).length"
            :aria-label="t('documents.figures.heading')"
            class="flex flex-wrap items-end gap-3 border-t border-border pt-4"
          >
            <StudyCourseFigure
              v-for="figure in figuresOf(page.index)"
              :key="figure.index"
              :document-id="summary.id"
              :figure="figure"
              size="small"
            />
          </section>
        </article>
      </template>
    </div>
  </section>
</template>

<style scoped>
/* Titres et tableaux du cours recopié : UiMarkdown ne met en forme que le texte courant. */
.page-text :deep(h2),
.page-text :deep(h3),
.page-text :deep(h4),
.page-text :deep(h5),
.page-text :deep(h6) {
  font-weight: 600;
  line-height: 1.25;
}
.page-text :deep(h2) {
  font-size: 1.5rem;
}
.page-text :deep(h3) {
  font-size: 1.25rem;
}
.page-text :deep(table) {
  border-collapse: collapse;
}
.page-text :deep(th),
.page-text :deep(td) {
  border: 1px solid var(--border-strong);
  padding: 0.25rem 0.75rem;
  text-align: left;
}
</style>
