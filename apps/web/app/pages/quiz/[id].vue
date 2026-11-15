<script setup lang="ts">
// Quiz tiré d'un cours déposé (STU-030, ADR-0013). Les questions viennent du modèle, d'après un
// document de l'élève : données non fiables, rendues par UiMarkdown (HTML échappé, DOMPurify).
// La correction se fait ici, une question à la fois ; le score n'est pas enregistré.
import { QuizDetail, type QuizQuestion } from "@studia/schemas";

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

const detail = ref<QuizDetail | null>(null);
const state = ref<
  "loading" | "preparing" | "slow" | "ready" | "failed" | "missing" | "unreachable"
>("loading");

const heading = computed(() =>
  detail.value?.document
    ? t("quiz.titleFor", { title: detail.value.document.title })
    : t("quiz.title"),
);
useSeoMeta({ title: () => heading.value, robots: "noindex" });

// --- Chargement : le quiz est relu tant qu'il est en préparation.
let polls = 0;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
/** Page quittée : une lecture encore en vol ne touche plus à rien. */
let left = false;
/** Lectures en échec de suite : une coupure passagère n'interrompt pas l'attente. */
let misses = 0;
/** Deux échecs de suite sont tolérés ; le troisième affiche l'erreur. */
const MAX_CONSECUTIVE_MISSES = 3;

async function load() {
  pollTimer = undefined;
  try {
    const id = encodeURIComponent(String(route.params.id));
    const fetched = QuizDetail.parse(await $fetch(`/v1/quizzes/${id}`));
    if (left) return;
    misses = 0;
    detail.value = fetched;
    if (fetched.status === "succeeded" && fetched.quiz?.questions.length) {
      state.value = "ready";
      await focusOn("question");
    } else if (fetched.status === "queued" || fetched.status === "running") {
      // Préparation anormalement longue : on cesse d'attendre, l'élève peut relancer la lecture.
      if (++polls >= QUIZ_POLL_MAX) state.value = "slow";
      else {
        state.value = "preparing";
        pollTimer = setTimeout(() => void load(), QUIZ_POLL_MS);
      }
    } else {
      state.value = "failed";
    }
  } catch (err) {
    if (left) return;
    const status = httpStatusOf(err);
    if (status === 401) return navigateTo(localePath("/connexion"));
    if (status === 404) state.value = "missing";
    // Au tout premier chargement, l'erreur est montrée tout de suite : rien n'indique encore que
    // le quiz existe. Pendant la préparation, une coupure passagère (réseau mobile, 502) ne change rien à l'écran.
    else if (state.value === "preparing" && ++misses < MAX_CONSECUTIVE_MISSES) {
      pollTimer = setTimeout(() => void load(), QUIZ_POLL_MS);
    } else state.value = "unreachable";
  }
}
function retry() {
  polls = 0;
  misses = 0;
  state.value = "loading";
  void load();
}
// Côté navigateur seulement : les questions n'entrent pas dans le HTML rendu par le serveur.
onMounted(load);
onBeforeUnmount(() => {
  left = true;
  clearTimeout(pollTimer);
});

const distress = computed(() => state.value === "failed" && detail.value?.error === "distress");
const failureText = computed(() => t(`quiz.failed.${quizFailureOf(detail.value?.error)}`));

// --- Déroulé : une question à la fois, corrigée dès qu'elle est validée.
const questions = computed<QuizQuestion[]>(() => detail.value?.quiz?.questions ?? []);
const current = ref(0);
const answers = ref<(QuizAnswer | undefined)[]>([]);
/** Choix en cours, pas encore validé. */
const picked = ref<QuizAnswer | undefined>();
const checked = ref(false);
const finished = ref(false);
/** Nombre de reprises du quiz : les cases d'une nouvelle partie sont de nouveaux éléments. */
const round = ref(0);

const severalPages = computed(() => questions.value.some((q) => (q.source?.page ?? 0) > 0));
const question = computed(() => questions.value[current.value]);
const last = computed(() => current.value === questions.value.length - 1);
const right = computed(() => !!question.value && isCorrect(question.value, picked.value));
const score = computed(() => scoreOf(questions.value, answers.value));

async function focusOn(id: string) {
  await nextTick();
  document.getElementById(id)?.focus();
}

/** Une réponse, en clair : la proposition choisie, ou « Vrai » / « Faux ». */
function answerText(q: QuizQuestion, answer: QuizAnswer | undefined): string {
  if (q.kind === "mcq") return typeof answer === "number" ? (q.choices[answer] ?? "") : "";
  return typeof answer === "boolean" ? t(answer ? "quiz.true" : "quiz.false") : "";
}
/** Leçon : le passage qui justifie la réponse. Exercices : l'exercice du document pris pour modèle. */
function sourceLabel(q: QuizQuestion) {
  if (detail.value?.quiz?.kind === "practice") return t("quiz.model");
  // Le numéro de page n'a d'intérêt que si le cours en a plusieurs.
  return severalPages.value
    ? t("quiz.sourcePage", { n: (q.source?.page ?? 0) + 1 })
    : t("quiz.source");
}
const objective = computed(() => detail.value?.quiz?.objective ?? "");

async function validate() {
  if (picked.value === undefined || checked.value) return;
  answers.value[current.value] = picked.value;
  checked.value = true;
  // Toute la correction prend le focus : verdict, bonne réponse, explication et passage du cours
  // sont lus d'une traite, avant le bouton « Suivante ».
  await focusOn("correction");
}
async function next() {
  if (last.value) {
    finished.value = true;
    return focusOn("resultat");
  }
  current.value++;
  picked.value = undefined;
  checked.value = false;
  await focusOn("question");
}
async function restart() {
  current.value = 0;
  answers.value = [];
  picked.value = undefined;
  checked.value = false;
  finished.value = false;
  round.value++;
  await focusOn("question");
}

const missed = computed(() =>
  questions.value
    .map((q, index) => ({ q, index, answer: answers.value[index] }))
    .filter(({ q, answer }) => !isCorrect(q, answer)),
);
const backLink = computed(() =>
  detail.value?.document
    ? { to: `/documents/${detail.value.document.id}`, label: t("quiz.backToCourse") }
    : { to: "/documents", label: t("quiz.backToDocuments") },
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
        <p role="status" class="text-statement">{{ t("quiz.preparing") }}</p>
        <p v-if="state === 'preparing'" class="max-w-[48ch] text-ink-muted">
          {{ t("quiz.preparingHint") }}
        </p>
      </div>
      <div v-else-if="state === 'missing'" class="flex flex-col gap-3">
        <h1 class="text-title">{{ t("quiz.title") }}</h1>
        <p class="text-statement">{{ t("quiz.notFound") }}</p>
      </div>
      <div
        v-else-if="state === 'unreachable' || state === 'slow'"
        class="flex flex-col items-start gap-3"
      >
        <h1 class="text-title break-words">{{ heading }}</h1>
        <!-- L'attente était annoncée : sa fin sans quiz doit l'être aussi. -->
        <p v-if="state === 'slow'" role="alert" class="max-w-[48ch] text-statement">
          {{ t("quiz.slow") }}
        </p>
        <p v-else role="alert" class="font-medium text-danger">{{ t("quiz.loadError") }}</p>
        <UiButton variant="secondary" @click="retry">{{ t("quiz.retry") }}</UiButton>
      </div>
      <div v-else-if="state === 'failed'" class="flex flex-col gap-4">
        <h1 class="text-title break-words">{{ heading }}</h1>
        <StudyHelpLines v-if="distress" />
        <p v-else role="alert" class="max-w-[52ch] font-medium text-danger">{{ failureText }}</p>
      </div>

      <!-- Résultat : le score, puis ce qui est à revoir avec le passage du cours. -->
      <template v-else-if="finished">
        <header class="flex flex-col gap-3">
          <h1 id="resultat" tabindex="-1" class="text-title focus:outline-none">
            {{ t("quiz.result.title") }}
            <!-- Le titre prend le focus : le score est lu avec lui. -->
            <span class="sr-only">
              {{ t("quiz.result.announce", { score, total: questions.length }) }}
            </span>
          </h1>
          <p class="text-statement" data-testid="score">
            {{ t("quiz.result.score", { score, total: questions.length }) }}
          </p>
          <p class="max-w-[48ch] text-ink-muted">
            {{ t(`quiz.result.${resultTone(score, questions.length)}`) }}
          </p>
        </header>

        <section v-if="missed.length" aria-labelledby="a-revoir" class="flex flex-col gap-4">
          <h2 id="a-revoir" class="text-statement">{{ t("quiz.result.reviewTitle") }}</h2>
          <ul class="flex flex-col gap-4">
            <li
              v-for="{ q, index, answer } in missed"
              :key="index"
              class="flex flex-col gap-3 rounded-card bg-surface px-5 py-5 forced-colors:border"
            >
              <UiMarkdown :source="q.prompt" class="font-medium text-ink" />
              <!-- Une réponse peut être une formule : elle passe par le même rendu que la question. -->
              <div class="flex flex-wrap items-baseline gap-x-2 text-ink-muted">
                <span>{{ t("quiz.result.yourAnswer") }}</span>
                <UiMarkdown :source="answerText(q, answer)" />
              </div>
              <div class="flex flex-wrap items-baseline gap-x-2 font-medium text-ink">
                <span>{{ t("quiz.rightAnswer") }}</span>
                <UiMarkdown :source="answerText(q, q.answer)" />
              </div>
              <UiMarkdown :source="q.explanation" class="text-ink" />
              <figure
                v-if="q.source"
                class="flex flex-col gap-1 border-l-4 border-border-strong pl-4"
              >
                <figcaption class="text-sm text-ink-muted">{{ sourceLabel(q) }}</figcaption>
                <blockquote><UiMarkdown :source="q.source.quote" class="text-ink" /></blockquote>
              </figure>
            </li>
          </ul>
        </section>

        <div class="flex flex-wrap gap-3">
          <UiButton size="lg" @click="restart">{{ t("quiz.result.again") }}</UiButton>
          <NuxtLinkLocale
            :to="backLink.to"
            :class="buttonClasses({ variant: 'secondary', size: 'lg' })"
          >
            {{ backLink.label }}
          </NuxtLinkLocale>
        </div>
      </template>

      <!-- Une question à la fois. -->
      <form v-else-if="question" class="flex flex-col gap-6" @submit.prevent="validate">
        <header class="flex flex-col gap-2">
          <h1 class="text-statement break-words text-ink-muted">{{ heading }}</h1>
          <p v-if="objective" class="text-ink" data-testid="objectif">
            {{ t("quiz.objective", { objective }) }}
          </p>
          <p class="text-sm text-ink-muted">
            {{ t("quiz.progress", { n: current + 1, total: questions.length }) }}
          </p>
        </header>

        <fieldset class="flex flex-col gap-4" :disabled="checked" aria-describedby="question">
          <legend class="sr-only">
            {{ t(question.kind === "mcq" ? "quiz.choicesLegend" : "quiz.trueFalseLegend") }}
          </legend>
          <div id="question" tabindex="-1" class="focus:outline-none">
            <!-- Déjà dit par la légende du groupe : pas lu une seconde fois. -->
            <p
              v-if="question.kind === 'true_false'"
              aria-hidden="true"
              class="text-sm text-ink-muted"
            >
              {{ t("quiz.trueFalseLegend") }}
            </p>
            <UiMarkdown :source="question.prompt" class="text-title text-ink" />
          </div>

          <div class="flex flex-col gap-3">
            <label
              v-for="(choice, index) in question.kind === 'mcq'
                ? question.choices
                : [t('quiz.true'), t('quiz.false')]"
              :key="`${round}-${current}-${index}`"
              class="flex cursor-pointer items-start gap-3 rounded-card border-2 bg-surface px-5 py-4 has-[:checked]:border-ink has-[:disabled]:cursor-default has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"
              :class="
                picked === (question.kind === 'mcq' ? index : index === 0)
                  ? 'border-ink'
                  : 'border-border-strong'
              "
            >
              <input
                v-model="picked"
                type="radio"
                name="reponse"
                class="mt-1.5 size-4 shrink-0 accent-[var(--primary)]"
                :value="question.kind === 'mcq' ? index : index === 0"
                :aria-label="choiceLabel(choice)"
              />
              <UiMarkdown
                v-if="question.kind === 'mcq'"
                :source="choice"
                class="text-lg text-ink"
              />
              <span v-else class="text-lg text-ink">{{ choice }}</span>
            </label>
          </div>
        </fieldset>

        <UiButton
          v-if="!checked"
          type="submit"
          size="lg"
          class="self-start"
          :disabled="picked === undefined"
        >
          {{ t("quiz.validate") }}
        </UiButton>

        <!-- Correction : le verdict en toutes lettres, l'explication, puis le passage du cours. -->
        <div
          v-else
          id="correction"
          role="group"
          aria-labelledby="verdict"
          tabindex="-1"
          class="flex flex-col gap-4 focus:outline-none"
        >
          <p
            id="verdict"
            class="text-statement font-medium"
            :class="right ? 'text-success' : 'text-danger'"
            :data-verdict="right ? 'juste' : 'faux'"
          >
            {{ t(right ? "quiz.correct" : "quiz.incorrect") }}
          </p>
          <div v-if="!right" class="flex flex-wrap items-baseline gap-x-2 font-medium text-ink">
            <span>{{ t("quiz.rightAnswer") }}</span>
            <UiMarkdown :source="answerText(question, question.answer)" />
          </div>
          <UiMarkdown :source="question.explanation" class="text-lg text-ink" />
          <figure
            v-if="question.source"
            class="flex flex-col gap-1 border-l-4 border-border-strong pl-4"
          >
            <figcaption class="text-sm text-ink-muted">{{ sourceLabel(question) }}</figcaption>
            <blockquote>
              <UiMarkdown :source="question.source.quote" class="text-ink" />
            </blockquote>
          </figure>
          <UiButton type="button" size="lg" class="self-start" @click="next">
            {{ t(last ? "quiz.finish" : "quiz.next") }}
          </UiButton>
        </div>
      </form>
    </div>
  </section>
</template>
