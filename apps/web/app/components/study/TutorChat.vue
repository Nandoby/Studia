<script setup lang="ts">
/**
 * Exercice guidé par le tuteur (STU-024, ADR-0009) : Studia pose une question, l'élève répond,
 * et ainsi de suite jusqu'à la réponse finale. En mode contrôle, Studia ne donne jamais la réponse.
 */
import { CreateGenerationResponse, TUTOR_MESSAGE_MAX } from "@studia/schemas";

const props = defineProps<{
  /** Premier tour de l'exercice : les messages suivants s'y rattachent. */
  conversationId: string;
  /** Flux de la réponse en cours ; null pour un exercice rouvert où c'est à l'élève d'écrire. */
  streamUrl: string | null;
  statement: string;
  exam: boolean;
  /** Fil d'un exercice rouvert depuis l'historique ; absent pour un exercice qui démarre. */
  initial?: TutorState;
}>();
const emit = defineEmits<{ restart: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();
const { follow } = useGenerationStream();

const state = ref<TutorState>(props.initial ?? startedTutor());
const draft = ref("");
const draftError = ref<string | undefined>();
type SendError = "busy" | "reply" | "rate_limited";
const sendError = ref<SendError | null>(null);
/** Limite de messages atteinte : l'exercice ne peut plus continuer. */
const full = ref(false);
const field = useTemplateRef<{ focus: () => void }>("field");

const waiting = computed(() => state.value.phase === "waiting");
const canWrite = computed(() => state.value.phase !== "solved" && !full.value);
/** La première question n'est jamais arrivée : rien à poursuivre, il faut relancer. */
const neverStarted = computed(
  () => state.value.phase === "failed" && state.value.messages.length === 0,
);

/** Modération (ADR-0010) : refus neutre, ou message de soutien si l'élève parle de sa détresse. */
const distress = computed(() => state.value.error === "distress");
const moderated = computed(() => state.value.error === "moderated");
const notice = computed(() => {
  if (distress.value) return "";
  if (moderated.value) return t("solver.errors.moderated");
  if (neverStarted.value) return t("solver.errors.interrupted");
  if (sendError.value === "rate_limited") return t("solver.errors.rate_limited");
  return sendError.value ? t(`solver.tutor.errors.${sendError.value}`) : "";
});

/** Réponse non arrivée : le message de l'élève retourne dans la saisie, sauf s'il a été écarté. */
function giveBack(next: TutorState, error: SendError | null = "reply") {
  state.value = next;
  if (next.unsent !== null) draft.value = next.unsent;
  const refused = next.error === "moderated" || next.error === "distress";
  if (next.phase === "failed" && next.messages.length > 0 && !refused) sendError.value = error;
}

function listen(streamUrl: string) {
  follow(
    streamUrl,
    (event) => giveBack(applyTutorEvent(state.value, event)),
    () => giveBack(failTutorTurn(state.value)),
  );
}
onMounted(() => {
  if (props.streamUrl) listen(props.streamUrl);
});

async function send() {
  if (waiting.value) return;
  draftError.value = undefined;
  sendError.value = null;
  await nextTick();
  const text = draft.value.trim();
  if (!text) {
    draftError.value = t("solver.tutor.missing");
    return field.value?.focus();
  }

  state.value = sendTutorMessage(state.value, text);
  draft.value = "";
  try {
    const response = CreateGenerationResponse.parse(
      await $fetch(`/v1/generations/${props.conversationId}/replies`, {
        method: "POST",
        body: { input: text },
      }),
    );
    listen(response.streamUrl);
  } catch (err) {
    if (httpStatusOf(err) === 401) return navigateTo(localePath("/connexion"));
    const code = apiErrorCode(err);
    if (code === "access_required") return navigateTo(localePath("/espace"));
    if (code === "conversation_full") {
      full.value = true;
      return giveBack(failTutorTurn(state.value), null);
    }
    const error = code === "too_many_active" ? "busy" : code === "rate_limited" ? code : "reply";
    giveBack(failTutorTurn(state.value), error);
  }
}
</script>

<template>
  <div class="flex flex-col gap-8">
    <UiCard as="div" class="flex flex-col gap-2">
      <h2 class="text-sm font-medium text-ink-muted">{{ t("solver.statement") }}</h2>
      <p class="whitespace-pre-wrap">{{ statement }}</p>
      <p v-if="exam" class="self-start rounded-control bg-highlight px-3 py-1 text-sm text-ink">
        {{ t("solver.tutor.examBadge") }}
      </p>
    </UiCard>

    <!-- Les messages sont annoncés à leur arrivée ; le focus reste dans la saisie. -->
    <ol aria-live="polite" class="flex flex-col gap-4">
      <li
        v-for="(message, index) in state.messages"
        :key="index"
        class="flex flex-col gap-1"
        :class="message.from === 'student' ? 'items-end' : 'items-start'"
      >
        <span class="text-sm font-medium text-ink-muted">
          {{ t(message.from === "student" ? "solver.tutor.you" : "solver.tutor.studia") }}
        </span>
        <p
          v-if="message.from === 'student'"
          class="max-w-[85%] rounded-card bg-surface px-4 py-3 text-lg whitespace-pre-wrap text-ink forced-colors:border"
        >
          {{ message.text }}
        </p>
        <UiMarkdown
          v-else
          :source="message.text"
          class="max-w-[85%] rounded-card bg-highlight px-4 py-3 text-lg text-ink"
        />
      </li>
    </ol>

    <p role="status" class="text-ink-muted">
      {{ waiting ? t("solver.tutor.thinking") : "" }}
    </p>

    <p v-if="state.phase === 'solved'" class="text-statement">{{ t("solver.tutor.solved") }}</p>
    <p v-else-if="full" class="max-w-[48ch] font-medium">{{ t("solver.tutor.full") }}</p>

    <form
      v-if="canWrite && !neverStarted"
      class="flex flex-col gap-3"
      novalidate
      @submit.prevent="send"
    >
      <UiTextArea
        ref="field"
        v-model="draft"
        name="reply"
        :rows="3"
        :maxlength="TUTOR_MESSAGE_MAX"
        :label="t('solver.tutor.replyLabel')"
        :hint="t('solver.tutor.replyHint')"
        :error="draftError"
        @keydown.enter.exact.prevent="send"
      />
      <UiButton type="submit" size="lg" class="self-start" :loading="waiting">
        {{ t("solver.tutor.send") }}
      </UiButton>
    </form>

    <div role="status"><StudyHelpLines v-if="distress" /></div>

    <!-- Erreurs : région toujours présente, annoncée à son remplissage. -->
    <p aria-live="assertive" class="font-medium text-danger">{{ notice }}</p>

    <UiButton variant="secondary" size="lg" class="self-start" @click="emit('restart')">
      {{ t("solver.restart") }}
    </UiButton>
  </div>
</template>
