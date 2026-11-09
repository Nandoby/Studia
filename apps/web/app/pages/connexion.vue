<script setup lang="ts">
definePageMeta({ middleware: "guest" });

const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();

useSeoMeta({ title: () => t("auth.signIn.metaTitle"), robots: "noindex" });

type FormError = "invalidEmail" | "rateLimited" | "generic";

const email = ref("");
const sending = ref(false);
const sentTo = ref<string | null>(null);
const error = ref<FormError | null>(null);
const sentHeading = ref<HTMLElement | null>(null);
const emailField = useTemplateRef<{ focus: () => void }>("emailField");

// Better Auth renvoie ici avec `?error=…` quand un lien est expiré ou déjà utilisé.
const linkInvalid = computed(() => typeof route.query.error === "string");

// Vérification minimale côté client ; l'API valide pour de bon.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function submit() {
  error.value = null;
  const value = email.value.trim();
  if (!EMAIL_SHAPE.test(value)) {
    error.value = "invalidEmail";
    emailField.value?.focus();
    return;
  }

  sending.value = true;
  try {
    await $fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      body: {
        email: value,
        callbackURL: localePath("/espace"),
        errorCallbackURL: localePath("/connexion"),
      },
    });
    sentTo.value = value;
    // Le formulaire disparaît : le focus va au message de confirmation (2.4.3).
    await nextTick();
    sentHeading.value?.focus();
  } catch (err) {
    error.value = httpStatusOf(err) === 429 ? "rateLimited" : "generic";
    emailField.value?.focus();
  } finally {
    sending.value = false;
  }
}

async function useAnotherEmail() {
  sentTo.value = null;
  email.value = "";
  // Le message de confirmation disparaît : le focus revient au champ (2.4.3).
  await nextTick();
  emailField.value?.focus();
}
</script>

<template>
  <section
    class="frame grid grid-cols-12 gap-x-4 gap-y-8 pt-10 pb-24 md:gap-x-6 md:pt-[10vh] md:pb-40"
  >
    <div class="col-span-12 flex flex-col gap-6 md:col-span-7 md:col-start-5">
      <template v-if="sentTo === null">
        <header class="flex flex-col gap-4">
          <h1 class="text-title">{{ t("auth.signIn.title") }}</h1>
          <p class="max-w-[36ch] text-statement">{{ t("auth.signIn.lead") }}</p>
        </header>

        <p v-if="linkInvalid" class="bg-surface px-4 py-3 font-medium text-danger">
          {{ t("auth.signIn.linkInvalid") }}
        </p>

        <!-- Le formulaire s'écrit sur une copie à grands carreaux, comme l'accueil. -->
        <form class="relative max-w-xl bg-surface p-6 md:p-8" novalidate @submit.prevent="submit">
          <UiSeyes />
          <div class="relative flex flex-col gap-4">
            <UiTextField
              ref="emailField"
              v-model="email"
              type="email"
              name="email"
              autocomplete="email"
              inputmode="email"
              required
              :label="t('auth.signIn.emailLabel')"
              :required-label="t('form.required')"
              :error="error === 'invalidEmail' ? t('auth.signIn.invalidEmail') : undefined"
            />
            <!-- Erreurs du serveur : région toujours présente, annoncée à son remplissage. -->
            <p aria-live="assertive" class="bg-surface font-medium text-danger">
              {{
                error === "rateLimited"
                  ? t("auth.signIn.rateLimited")
                  : error === "generic"
                    ? t("auth.signIn.generic")
                    : ""
              }}
            </p>
            <UiButton type="submit" variant="primary" size="lg" block :loading="sending">
              {{ t("auth.signIn.submit") }}
            </UiButton>
          </div>
        </form>
      </template>

      <template v-else>
        <h1 ref="sentHeading" tabindex="-1" class="text-title focus:outline-none">
          {{ t("auth.signIn.sentTitle") }}
        </h1>
        <p class="max-w-[36ch] text-statement">
          {{ t("auth.signIn.sentBody", { email: sentTo }) }}
        </p>
        <p class="max-w-[48ch] text-lg">{{ t("auth.signIn.sentHint") }}</p>
        <div>
          <UiButton variant="secondary" @click="useAnotherEmail">
            {{ t("auth.signIn.otherEmail") }}
          </UiButton>
        </div>
      </template>
    </div>

    <!-- Dans la marge : ce qu'il faut savoir avant de saisir son adresse. -->
    <p class="col-span-12 max-w-[30ch] text-lg text-ink-muted md:col-span-3 md:row-start-1 md:pt-3">
      {{ t("auth.signIn.note") }}
    </p>
  </section>
</template>
