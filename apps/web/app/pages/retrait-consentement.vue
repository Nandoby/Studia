<script setup lang="ts">
/**
 * Retrait de l'accord parental (STU-062, RGPD art. 7.3) : lien permanent envoyé au tuteur dans
 * l'email qui confirme son accord. Même principe que la page d'accord : jeton dans le fragment,
 * aperçu, puis retrait seulement sur action explicite. Effet immédiat côté élève.
 */
import { GuardianRevocationStatus, GuardianTokenRequest } from "@studia/schemas";

const { t } = useI18n();

useSeoMeta({ title: () => t("revoke.metaTitle"), robots: "noindex, nofollow" });
useHead({ meta: [{ name: "referrer", content: "no-referrer" }] });

type State = "checking" | "active" | "revoked" | "invalid" | "rateLimited" | "generic";

const state = ref<State>("checking");
const studentEmail = ref("");
const revoking = ref(false);
let token: string | null = null;

const heading = ref<HTMLElement | null>(null);

const status = computed(
  () =>
    ({
      checking: t("consent.checking"),
      active: "",
      revoked: t("revoke.revokedTitle"),
      invalid: t("revoke.invalidTitle"),
      rateLimited: t("consent.rateLimited"),
      generic: t("consent.generic"),
    })[state.value],
);

function fail(err: unknown) {
  const code = apiErrorCode(err);
  state.value =
    code === "invalid_token" ? "invalid" : code === "too_many_requests" ? "rateLimited" : "generic";
}

async function call(path: "lookup" | "confirm") {
  const body = GuardianTokenRequest.parse({ token });
  const result = GuardianRevocationStatus.parse(
    await $fetch(`/v1/guardian-consents/revocation/${path}`, { method: "POST", body }),
  );
  studentEmail.value = result.studentEmail;
  state.value = result.status;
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

async function revoke() {
  revoking.value = true;
  try {
    await call("confirm");
  } catch (err) {
    fail(err);
  } finally {
    revoking.value = false;
  }
  await nextTick();
  heading.value?.focus();
}

/** Après « Réessayer », le bouton disparaît : le point de départ revient au titre. */
async function retry() {
  await lookup();
  await nextTick();
  heading.value?.focus();
}

onMounted(() => {
  token = readFragmentToken();
  return lookup();
});
</script>

<template>
  <section class="frame grid grid-cols-12 gap-x-4 pt-10 pb-24 md:gap-x-6 md:pt-[8vh] md:pb-40">
    <div class="col-span-12 flex flex-col items-start gap-6 lg:col-span-8 lg:col-start-3">
      <h1 ref="heading" tabindex="-1" class="text-title focus:outline-none">
        {{
          state === "revoked"
            ? t("revoke.revokedTitle")
            : state === "invalid"
              ? t("revoke.invalidTitle")
              : t("revoke.title")
        }}
      </h1>

      <!-- Annonce courte de chaque changement d'état ; le contenu reste hors de la région. -->
      <p role="status" class="sr-only">{{ status }}</p>

      <div class="flex w-full flex-col items-start gap-6">
        <template v-if="state === 'checking'">
          <p class="text-statement">{{ t("consent.checking") }}</p>
          <p class="text-lg text-ink-muted">{{ t("consent.noscript") }}</p>
        </template>

        <template v-else-if="state === 'active'">
          <p class="max-w-[44ch] text-statement">
            {{ t("revoke.active", { email: studentEmail }) }}
          </p>
          <div class="w-full max-w-2xl rounded-card bg-surface p-6 forced-colors:border md:p-8">
            <h2 class="text-statement">{{ t("revoke.effectsTitle") }}</h2>
            <ul role="list" class="mt-4 flex flex-col gap-3 text-lg">
              <li v-for="n in 3" :key="n" class="flex items-baseline gap-3">
                <span
                  class="size-3 shrink-0 rounded-tab bg-tab-salmon forced-colors:border"
                  aria-hidden="true"
                />
                {{ t(`revoke.effect${n}`) }}
              </li>
            </ul>
          </div>
          <UiButton size="lg" :loading="revoking" @click="revoke">
            {{ t("revoke.confirm") }}
          </UiButton>
        </template>

        <p v-else-if="state === 'revoked'" class="max-w-[44ch] text-statement">
          {{ t("revoke.revokedBody", { email: studentEmail }) }}
        </p>

        <p v-else-if="state === 'invalid'" class="max-w-[52ch] text-statement">
          {{ t("revoke.invalidBody") }}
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
