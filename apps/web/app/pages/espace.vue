<script setup lang="ts">
// Espace connecté (STU-067) et orientation selon `access` (STU-064, ADR-0005) : déclaration
// d'âge, puis, avant 15 ans, demande d'accord parental et attente de sa confirmation.
import type { MeResponse } from "@studia/schemas";

definePageMeta({ middleware: "auth" });

const { t } = useI18n();
const localePath = useLocalePath();
const { user, clear, refresh } = useCurrentUser();

useSeoMeta({ title: () => t("auth.space.metaTitle"), robots: "noindex" });

type Step = "age" | "guardian" | "waiting" | "ready";

const step = computed<Step | null>(() => {
  const me = user.value;
  if (!me) return null;
  if (me.access === "onboarding") return "age";
  if (me.access === "restricted") return me.guardianConsent === "pending" ? "waiting" : "guardian";
  return "ready";
});

// À chaque nouvelle étape, le point de départ du clavier et du lecteur d'écran est son titre.
watch(step, async (next, previous) => {
  if (!previous || next === previous) return;
  await nextTick();
  document.getElementById("espace-titre")?.focus();
});

function onDeclared(me: MeResponse) {
  user.value = me;
}

// Attente du parent : vérifier, renvoyer ou changer d'adresse. Une seule annonce à la fois.
type Notice = "stillPending" | "sent" | "checkFailed";
const notice = ref<Notice | null>(null);
const checking = ref(false);
const changingAddress = ref(false);

/** Profil à jour ; en cas d'échec (réseau, serveur), une annonce plutôt qu'un rejet muet. */
async function reload(): Promise<MeResponse | null | undefined> {
  try {
    return await refresh();
  } catch {
    notice.value = "checkFailed";
    return undefined;
  }
}

async function checkNow() {
  checking.value = true;
  notice.value = null;
  await nextTick();
  try {
    const me = await reload();
    if (me?.guardianConsent === "pending") notice.value = "stillPending";
  } finally {
    checking.value = false;
  }
}

async function onGuardianSent() {
  const wasWaiting = step.value === "waiting";
  changingAddress.value = false;
  notice.value = null;
  const me = await reload();
  if (me !== undefined && wasWaiting) {
    notice.value = "sent";
    await nextTick();
    document.getElementById("espace-titre")?.focus();
  }
}

const signingOut = ref(false);
const signOutFailed = ref(false);

// Session expirée pendant l'attente (refresh renvoie null) : retour à la connexion.
watch(user, async (me) => {
  if (me === null && !signingOut.value) await navigateTo(localePath("/connexion"));
});

async function signOut() {
  signingOut.value = true;
  signOutFailed.value = false;
  try {
    await $fetch("/api/auth/sign-out", { method: "POST", body: {} });
    clear();
    await navigateTo(localePath("/"));
  } catch {
    // La session a pu être fermée malgré l'erreur : si c'est le cas, on sort quand même.
    const stillSignedIn = await refresh().catch(() => user.value);
    if (stillSignedIn) signOutFailed.value = true;
    else await navigateTo(localePath("/"));
  } finally {
    signingOut.value = false;
  }
}
</script>

<template>
  <section class="frame grid grid-cols-12 gap-x-4 pt-10 pb-24 md:gap-x-6 md:pt-[8vh] md:pb-40">
    <div class="col-span-12 flex flex-col gap-10 lg:col-span-8 lg:col-start-3">
      <SpaceAge v-if="step === 'age'" @declared="onDeclared" />

      <div v-else-if="step === 'guardian'" class="flex flex-col gap-6">
        <header class="flex flex-col gap-4">
          <h1 id="espace-titre" tabindex="-1" class="text-title focus:outline-none">
            {{ t("auth.guardian.title") }}
          </h1>
          <p class="max-w-[44ch] text-statement">{{ t("auth.guardian.lead") }}</p>
        </header>
        <SpaceGuardian @sent="onGuardianSent" />
        <p class="max-w-[48ch] text-ink-muted">{{ t("auth.guardian.meanwhile") }}</p>
      </div>

      <div v-else-if="step === 'waiting'" class="flex flex-col items-start gap-6">
        <header class="flex flex-col gap-4">
          <h1 id="espace-titre" tabindex="-1" class="text-title focus:outline-none">
            {{ t("auth.waiting.title") }}
          </h1>
          <p class="max-w-[40ch] text-statement">{{ t("auth.waiting.body") }}</p>
        </header>
        <p class="max-w-[48ch] text-lg">{{ t("auth.waiting.hint") }}</p>
        <p class="max-w-[48ch] text-ink-muted">{{ t("auth.guardian.meanwhile") }}</p>
        <!-- Annonces : vérification sans résultat, ou nouvel email parti. -->
        <p aria-live="polite" class="font-medium">
          {{ notice ? t(`auth.waiting.${notice}`) : "" }}
        </p>
        <div class="flex flex-wrap gap-3">
          <UiButton :loading="checking" @click="checkNow">{{ t("auth.waiting.check") }}</UiButton>
          <UiButton
            variant="secondary"
            :aria-expanded="changingAddress"
            aria-controls="changer-adresse"
            @click="changingAddress = !changingAddress"
          >
            {{ t("auth.waiting.change") }}
          </UiButton>
        </div>
        <div id="changer-adresse" class="w-full" :hidden="!changingAddress">
          <SpaceGuardian v-if="changingAddress" autofocus @sent="onGuardianSent" />
        </div>
      </div>

      <div v-else-if="step === 'ready'" class="flex flex-col items-start gap-6">
        <h1 id="espace-titre" tabindex="-1" class="text-title focus:outline-none">
          {{ t("auth.space.title") }}
        </h1>
        <p v-if="user" class="text-statement">{{ t("auth.space.ready") }}</p>
        <div class="flex flex-wrap gap-3">
          <NuxtLinkLocale to="/exercice" :class="buttonClasses({ variant: 'primary', size: 'lg' })">
            {{ t("auth.space.solve") }}
          </NuxtLinkLocale>
          <NuxtLinkLocale
            to="/documents"
            :class="buttonClasses({ variant: 'secondary', size: 'lg' })"
          >
            {{ t("auth.space.upload") }}
          </NuxtLinkLocale>
        </div>
      </div>

      <div class="flex flex-col items-start gap-3 pt-6">
        <p v-if="user" class="text-ink-muted">
          {{ t("auth.space.signedInAs", { email: user.email }) }}
        </p>
        <UiButton variant="secondary" :loading="signingOut" @click="signOut">
          {{ t("auth.space.signOut") }}
        </UiButton>
        <!-- Région toujours présente (annoncée à son remplissage), comme les erreurs de UiTextField. -->
        <p aria-live="assertive" class="text-sm font-medium text-danger">
          {{ signOutFailed ? t("auth.space.signOutError") : "" }}
        </p>
      </div>
    </div>
  </section>
</template>
