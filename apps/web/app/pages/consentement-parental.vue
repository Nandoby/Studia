<script setup lang="ts">
/**
 * Page du parent (STU-064, ADR-0005) : le lien de l'email porte le jeton dans le fragment
 * (`#token=…`), jamais envoyé à un serveur ni journalisé. La page le lit dans le navigateur,
 * montre ce qui est demandé, puis confirme seulement sur action explicite : ouvrir le lien ne
 * suffit pas (les antivirus de messagerie suivent les liens d'eux-mêmes).
 */
import { GuardianConsentStatus, GuardianTokenRequest } from "@studia/schemas";

const { t } = useI18n();

useSeoMeta({ title: () => t("consent.metaTitle"), robots: "noindex, nofollow" });
// Rien de cette page (adresse masquée, jeton) ne part vers un autre site.
useHead({ meta: [{ name: "referrer", content: "no-referrer" }] });

type State = "checking" | "pending" | "granted" | "invalid" | "rateLimited" | "generic";

const state = ref<State>("checking");
const studentEmail = ref("");
const confirming = ref(false);
let token: string | null = null;

const heading = ref<HTMLElement | null>(null);

function fail(err: unknown) {
  const code = apiErrorCode(err);
  state.value =
    code === "invalid_token" ? "invalid" : code === "too_many_requests" ? "rateLimited" : "generic";
}

async function call(path: "lookup" | "confirm") {
  const body = GuardianTokenRequest.parse({ token });
  const result = GuardianConsentStatus.parse(
    await $fetch(`/v1/guardian-consents/${path}`, { method: "POST", body }),
  );
  studentEmail.value = result.studentEmail;
  state.value = result.status;
}

/**
 * Lit le jeton une seule fois, puis le retire de la barre d'adresse et de l'historique : un
 * appareil partagé (avec l'enfant, par exemple) ne le garde pas. Il reste en mémoire pour la
 * confirmation ; recharger la page demande de rouvrir le lien de l'email.
 */
function readToken(): string | null {
  const candidate = new URLSearchParams(window.location.hash.slice(1)).get("token");
  if (window.location.hash) {
    history.replaceState(history.state, "", window.location.pathname + window.location.search);
  }
  return GuardianTokenRequest.safeParse({ token: candidate }).success ? candidate : null;
}

async function lookup() {
  state.value = "checking";
  if (!token) {
    state.value = "invalid";
    return;
  }
  try {
    await call("lookup");
  } catch (err) {
    fail(err);
  }
}

async function confirm() {
  confirming.value = true;
  try {
    await call("confirm");
  } catch (err) {
    fail(err);
  } finally {
    confirming.value = false;
  }
  await nextTick();
  heading.value?.focus();
}

const status = computed(
  () =>
    ({
      checking: t("consent.checking"),
      pending: "",
      granted: t("consent.grantedTitle"),
      invalid: t("consent.invalidTitle"),
      rateLimited: t("consent.rateLimited"),
      generic: t("consent.generic"),
    })[state.value],
);

/** Après « Réessayer », le bouton disparaît : le point de départ revient au titre. */
async function retry() {
  await lookup();
  await nextTick();
  heading.value?.focus();
}

onMounted(() => {
  token = readToken();
  return lookup();
});
</script>

<template>
  <section class="frame grid grid-cols-12 gap-x-4 pt-10 pb-24 md:gap-x-6 md:pt-[8vh] md:pb-40">
    <div class="col-span-12 flex flex-col items-start gap-6 lg:col-span-8 lg:col-start-3">
      <h1 ref="heading" tabindex="-1" class="text-title focus:outline-none">
        {{
          state === "granted"
            ? t("consent.grantedTitle")
            : state === "invalid"
              ? t("consent.invalidTitle")
              : t("consent.title")
        }}
      </h1>

      <!-- Annonce courte de chaque changement d'état ; le contenu reste hors de la région. -->
      <p role="status" class="sr-only">{{ status }}</p>

      <div class="flex w-full flex-col items-start gap-6">
        <template v-if="state === 'checking'">
          <p class="text-statement">{{ t("consent.checking") }}</p>
          <!-- Sans JavaScript, la page reste ici : le texte suivant le dit. -->
          <p class="text-lg text-ink-muted">{{ t("consent.noscript") }}</p>
        </template>

        <template v-else-if="state === 'pending'">
          <p class="max-w-[44ch] text-statement">
            {{ t("consent.request", { email: studentEmail }) }}
          </p>
          <p class="max-w-[52ch] text-lg">{{ t("consent.why") }}</p>
          <div class="w-full max-w-2xl rounded-card bg-surface p-6 forced-colors:border md:p-8">
            <h2 class="text-statement">{{ t("consent.listTitle") }}</h2>
            <ul role="list" class="mt-4 flex flex-col gap-3 text-lg">
              <li v-for="n in 3" :key="n" class="flex items-baseline gap-3">
                <span
                  class="size-3 shrink-0 rounded-tab bg-accent forced-colors:border"
                  aria-hidden="true"
                />
                {{ t(`consent.item${n}`) }}
              </li>
            </ul>
          </div>
          <UiButton size="lg" :loading="confirming" @click="confirm">
            {{ t("consent.confirm") }}
          </UiButton>
          <p class="max-w-[52ch] text-ink-muted">{{ t("consent.ignore") }}</p>
        </template>

        <p v-else-if="state === 'granted'" class="max-w-[44ch] text-statement">
          {{ t("consent.grantedBody", { email: studentEmail }) }}
        </p>

        <p v-else-if="state === 'invalid'" class="max-w-[52ch] text-statement">
          {{ t("consent.invalidBody") }}
        </p>

        <template v-else>
          <p class="max-w-[52ch] text-statement font-medium text-danger">
            {{ t(`consent.${state}`) }}
          </p>
          <UiButton variant="secondary" @click="retry">{{ t("consent.retry") }}</UiButton>
        </template>
      </div>
    </div>
  </section>
</template>
