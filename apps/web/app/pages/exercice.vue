<script setup lang="ts">
// Un exercice, deux façons de travailler :
// - « Explique-moi » (STU-023, ADR-0008) : rien n'est montré d'emblée, un indice donne la méthode
//   de l'étape suivante, le détail et la réponse ne viennent que si l'élève les demande ;
// - « Guide-moi » (STU-024, ADR-0009) : Studia pose des questions, l'élève trouve. En mode
//   contrôle, Studia ne donne jamais la réponse.
import { CreateGenerationResponse, GENERATION_INPUT_MAX } from "@studia/schemas";

definePageMeta({
  middleware: [
    "auth",
    // Accès complet requis (âge déclaré, accord parental si besoin) : sinon l'espace l'explique.
    () => {
      const { user } = useCurrentUser();
      if (user.value && user.value.access !== "full") return navigateTo(useLocalePath()("/espace"));
    },
  ],
});

const { t } = useI18n();
const localePath = useLocalePath();

useSeoMeta({ title: () => t("solver.metaTitle"), robots: "noindex" });

const input = ref("");
const inputError = ref<string | undefined>();
type StartError = "insufficient_credits" | "too_many_active" | "rate_limited" | "generic";
const startError = ref<StartError | null>(null);
const field = useTemplateRef<{ focus: () => void }>("field");

const mode = ref<"solution" | "tutor">("solution");
const exam = ref(false);
/** Envoi de l'énoncé en cours (mode « Guide-moi » : la discussion s'ouvre à la réponse de l'API). */
const starting = ref(false);
/** Exercice guidé en cours : son premier tour et le flux de la première question. */
const tutor = ref<{ conversationId: string; streamUrl: string; exam: boolean } | null>(null);

/** L'énoncé envoyé, réaffiché au-dessus des étapes. */
const statement = ref("");
const solution = ref<SolutionState>(emptySolution());
const reveal = ref<Reveal>(hiddenReveal());

const started = computed(() => solution.value.phase !== "idle" || tutor.value !== null);
const lead = computed(() => {
  if (!started.value) return t("solver.lead");
  return t(tutor.value ? "solver.guideLead" : "solver.tryFirst");
});
/** Échec de l'explication : refus de la modération (ADR-0010), ou explication interrompue. */
const distress = computed(() => solution.value.error === "distress");
const failure = computed(() => {
  if (solution.value.phase !== "failed" || distress.value) return "";
  return t(
    solution.value.error === "moderated" ? "solver.errors.moderated" : "solver.errors.interrupted",
  );
});
const action = computed(() => nextAction(solution.value, reveal.value));
const visibleSteps = computed(() => solution.value.steps.slice(0, reveal.value.shown));
const actionLabel = computed(() => {
  switch (action.value) {
    case "hint":
      return t(reveal.value.shown === 0 ? "solver.firstHint" : "solver.nextHint");
    case "work":
      return t("solver.showWork");
    case "answer":
      return t("solver.showAnswer");
    default:
      return t("solver.writing");
  }
});

/** Le calcul d'une étape est visible si l'élève l'a demandé, ou s'il est déjà passé à la suite. */
const workVisible = (index: number) => index < reveal.value.shown - 1 || reveal.value.work;

const { follow, close: closeStream } = useGenerationStream();

/** Le flux s'est arrêté sans fin annoncée : les étapes déjà reçues restent consultables. */
function interrupt() {
  solution.value = applyEvent(solution.value, { type: "error", code: "interrupted", message: "" });
}

async function submit() {
  inputError.value = undefined;
  startError.value = null;
  await nextTick();
  const text = input.value.trim();
  if (!text) {
    inputError.value = t("solver.missing");
    return field.value?.focus();
  }

  if (starting.value) return;
  const guided = mode.value === "tutor";
  statement.value = text;
  reveal.value = hiddenReveal();
  starting.value = true;
  if (!guided) solution.value = { ...emptySolution(), phase: "starting" };
  try {
    const body = guided
      ? { type: "tutor", input: text, exam: exam.value }
      : { type: "solution", input: text };
    const response = CreateGenerationResponse.parse(
      await $fetch("/v1/generations", { method: "POST", body }),
    );
    if (guided) {
      tutor.value = {
        conversationId: response.generationId,
        streamUrl: response.streamUrl,
        exam: exam.value,
      };
    } else {
      follow(
        response.streamUrl,
        (event) => (solution.value = applyEvent(solution.value, event)),
        interrupt,
      );
    }
    await nextTick();
    document.getElementById("exercice-titre")?.focus();
  } catch (err) {
    solution.value = emptySolution();
    if (httpStatusOf(err) === 401) return navigateTo(localePath("/connexion"));
    const code = apiErrorCode(err);
    if (code === "access_required") return navigateTo(localePath("/espace"));
    startError.value =
      code === "insufficient_credits" || code === "too_many_active" || code === "rate_limited"
        ? code
        : "generic";
  } finally {
    starting.value = false;
  }
}

async function restart() {
  closeStream();
  tutor.value = null;
  solution.value = emptySolution();
  reveal.value = hiddenReveal();
  input.value = "";
  await nextTick();
  field.value?.focus();
}
</script>

<template>
  <section class="frame grid grid-cols-12 gap-x-4 pt-10 pb-24 md:gap-x-6 md:pt-[8vh] md:pb-40">
    <div class="col-span-12 flex flex-col gap-10 lg:col-span-8 lg:col-start-3">
      <header class="flex flex-col gap-4">
        <h1 id="exercice-titre" tabindex="-1" class="text-title focus:outline-none">
          {{ t("solver.title") }}
        </h1>
        <p class="max-w-[44ch] text-statement">
          {{ lead }}
        </p>
      </header>

      <form
        v-if="!started"
        class="flex flex-col gap-4 rounded-card bg-surface p-6 forced-colors:border md:p-8"
        novalidate
        @submit.prevent="submit"
      >
        <UiTextArea
          ref="field"
          v-model="input"
          name="statement"
          required
          :maxlength="GENERATION_INPUT_MAX"
          :label="t('solver.inputLabel')"
          :required-label="t('form.required')"
          :hint="t('solver.inputHint')"
          :error="inputError"
        />
        <fieldset class="flex flex-col gap-3">
          <legend class="mb-3 font-medium text-ink">{{ t("solver.modeLegend") }}</legend>
          <label class="flex items-start gap-3">
            <input v-model="mode" type="radio" name="mode" value="solution" class="choice" />
            <span class="flex flex-col">
              <span class="font-medium">{{ t("solver.modeExplain") }}</span>
              <span class="text-sm text-ink-muted">{{ t("solver.modeExplainHint") }}</span>
            </span>
          </label>
          <label class="flex items-start gap-3">
            <input v-model="mode" type="radio" name="mode" value="tutor" class="choice" />
            <span class="flex flex-col">
              <span class="font-medium">{{ t("solver.modeGuide") }}</span>
              <span class="text-sm text-ink-muted">{{ t("solver.modeGuideHint") }}</span>
            </span>
          </label>
          <!-- Le mode contrôle n'existe que pour « Guide-moi ». -->
          <label v-if="mode === 'tutor'" class="ml-8 flex items-start gap-3">
            <input v-model="exam" type="checkbox" name="exam" class="choice" />
            <span class="flex flex-col">
              <span class="font-medium">{{ t("solver.exam") }}</span>
              <span class="text-sm text-ink-muted">{{ t("solver.examHint") }}</span>
            </span>
          </label>
        </fieldset>
        <UiButton type="submit" size="lg" block :loading="starting">
          {{ t(mode === "tutor" ? "solver.submitGuide" : "solver.submit") }}
        </UiButton>
        <!-- Erreur du serveur : région toujours présente, annoncée à son remplissage. -->
        <p aria-live="assertive" class="font-medium text-danger">
          {{ startError ? t(`solver.errors.${startError}`) : "" }}
        </p>
      </form>

      <StudyTutorChat
        v-else-if="tutor"
        :key="tutor.conversationId"
        :conversation-id="tutor.conversationId"
        :stream-url="tutor.streamUrl"
        :statement="statement"
        :exam="tutor.exam"
        @restart="restart"
      />

      <div v-else class="flex flex-col gap-8">
        <UiCard as="div" class="flex flex-col gap-2">
          <h2 class="text-sm font-medium text-ink-muted">{{ t("solver.statement") }}</h2>
          <p class="whitespace-pre-wrap">{{ statement }}</p>
        </UiCard>

        <!-- Ce que l'élève dévoile est annoncé au fur et à mesure, le focus reste sur le bouton. -->
        <div aria-live="polite" class="flex flex-col gap-8">
          <ol v-if="visibleSteps.length" class="flex flex-col gap-8">
            <li v-for="(step, index) in visibleSteps" :key="index" class="flex flex-col gap-3">
              <h2 class="text-statement">{{ t("solver.step", { n: index + 1 }) }}</h2>
              <UiMarkdown :source="step.explanation" class="text-lg" />
              <UiMarkdown
                v-if="step.work && workVisible(index)"
                :source="step.work"
                class="rounded-control bg-highlight px-4 py-3 text-lg text-ink"
              />
            </li>
          </ol>
          <div v-if="reveal.answer && solution.answer" class="flex flex-col gap-3">
            <h2 class="text-statement">{{ t("solver.answer") }}</h2>
            <UiMarkdown
              :source="solution.answer"
              class="rounded-control bg-highlight px-4 py-3 text-lg font-medium text-ink"
            />
            <p class="max-w-[48ch] text-ink-muted">{{ t("solver.finished") }}</p>
          </div>
        </div>

        <div role="status"><StudyHelpLines v-if="distress" /></div>

        <p aria-live="assertive" class="font-medium text-danger">{{ failure }}</p>

        <div class="flex flex-wrap gap-3">
          <UiButton
            v-if="action !== 'none'"
            size="lg"
            :loading="action === 'wait'"
            @click="reveal = advance(solution, reveal)"
          >
            {{ actionLabel }}
          </UiButton>
          <UiButton variant="secondary" size="lg" @click="restart">
            {{ t("solver.restart") }}
          </UiButton>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* Cases et boutons radio natifs, à la taille du texte et dans la couleur de la marque. */
.choice {
  width: 1.25rem;
  height: 1.25rem;
  margin-top: 0.125rem;
  flex-shrink: 0;
  accent-color: var(--primary);
}
</style>
