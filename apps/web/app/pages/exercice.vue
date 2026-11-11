<script setup lang="ts">
// Solveur pas à pas (STU-023, ADR-0008) : l'élève écrit son énoncé, puis avance à son rythme.
// Rien n'est montré d'emblée : un indice donne la méthode de l'étape suivante, le calcul et la
// réponse ne viennent que s'il les demande.
import { CreateGenerationResponse, GENERATION_INPUT_MAX, SseEvent } from "@studia/schemas";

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
type StartError = "insufficient_credits" | "too_many_active" | "generic";
const startError = ref<StartError | null>(null);
const field = useTemplateRef<{ focus: () => void }>("field");

/** L'énoncé envoyé, réaffiché au-dessus des étapes. */
const statement = ref("");
const solution = ref<SolutionState>(emptySolution());
const reveal = ref<Reveal>(hiddenReveal());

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

let source: EventSource | null = null;
function closeStream() {
  source?.close();
  source = null;
}
onBeforeUnmount(closeStream);

/** Le flux s'est arrêté sans fin annoncée : les étapes déjà reçues restent consultables. */
function interrupt() {
  closeStream();
  solution.value = applyEvent(solution.value, { type: "error", code: "interrupted", message: "" });
}

function follow(streamUrl: string) {
  const stream = new EventSource(streamUrl);
  source = stream;
  let failures = 0;

  const onEvent = (message: Event) => {
    if (source !== stream) return;
    // « error » est aussi l'événement natif de coupure : seul un message porte des données.
    if (!(message instanceof MessageEvent) || typeof message.data !== "string") {
      // Coupure : le navigateur se reconnecte seul et reprend (Last-Event-ID). On abandonne
      // si la connexion est refusée ou si les coupures s'enchaînent.
      failures++;
      if (stream.readyState === EventSource.CLOSED || failures > 4) interrupt();
      return;
    }
    failures = 0;
    let data: unknown;
    try {
      data = JSON.parse(message.data);
    } catch {
      return;
    }
    const event = SseEvent.safeParse(data);
    if (!event.success) return;
    solution.value = applyEvent(solution.value, event.data);
    if (event.data.type === "done" || event.data.type === "error") closeStream();
  };
  for (const type of ["status", "step", "done", "error"]) stream.addEventListener(type, onEvent);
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

  statement.value = text;
  reveal.value = hiddenReveal();
  solution.value = { ...emptySolution(), phase: "starting" };
  try {
    const response = CreateGenerationResponse.parse(
      await $fetch("/v1/generations", { method: "POST", body: { type: "solution", input: text } }),
    );
    follow(response.streamUrl);
    await nextTick();
    document.getElementById("exercice-titre")?.focus();
  } catch (err) {
    solution.value = emptySolution();
    if (httpStatusOf(err) === 401) return navigateTo(localePath("/connexion"));
    const code = apiErrorCode(err);
    if (code === "access_required") return navigateTo(localePath("/espace"));
    startError.value =
      code === "insufficient_credits" || code === "too_many_active" ? code : "generic";
  }
}

async function restart() {
  closeStream();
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
          {{ solution.phase === "idle" ? t("solver.lead") : t("solver.tryFirst") }}
        </p>
      </header>

      <form
        v-if="solution.phase === 'idle'"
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
        <UiButton type="submit" size="lg" block>{{ t("solver.submit") }}</UiButton>
        <!-- Erreur du serveur : région toujours présente, annoncée à son remplissage. -->
        <p aria-live="assertive" class="font-medium text-danger">
          {{ startError ? t(`solver.errors.${startError}`) : "" }}
        </p>
      </form>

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

        <p aria-live="assertive" class="font-medium text-danger">
          {{ solution.phase === "failed" ? t("solver.errors.interrupted") : "" }}
        </p>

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
