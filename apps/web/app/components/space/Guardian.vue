<script setup lang="ts">
/**
 * Demande d'accord parental (STU-064, ADR-0005) : l'élève de moins de 15 ans donne l'adresse
 * d'un parent, qui reçoit un lien de confirmation. Sert aussi à renvoyer ou changer d'adresse.
 */
const props = withDefaults(defineProps<{ autofocus?: boolean }>(), { autofocus: false });
const emit = defineEmits<{ sent: [] }>();

const { t } = useI18n();

type FormError = "invalidEmail" | "isStudent" | "rateLimited" | "generic";

const email = ref("");
const error = ref<FormError | null>(null);
const sending = ref(false);
const emailField = useTemplateRef<{ focus: () => void }>("emailField");

// Vérification minimale côté client ; l'API valide pour de bon.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ERRORS: Record<string, FormError> = {
  invalid_request: "invalidEmail",
  guardian_is_student: "isStudent",
  too_many_requests: "rateLimited",
};

// Ouvert à la demande (changer d'adresse) : on commence par le champ.
onMounted(() => {
  if (props.autofocus) emailField.value?.focus();
});

async function submit() {
  error.value = null;
  // Même erreur deux fois de suite : le texte change, elle est annoncée à nouveau.
  await nextTick();
  const value = email.value.trim();
  if (!EMAIL_SHAPE.test(value)) {
    error.value = "invalidEmail";
    emailField.value?.focus();
    return;
  }
  sending.value = true;
  try {
    await $fetch("/v1/me/guardian-consent", { method: "POST", body: { guardianEmail: value } });
    emit("sent");
  } catch (err) {
    const code = apiErrorCode(err);
    // Consentement déjà donné ou plus nécessaire : le profil à jour décide de la suite.
    if (code === "consent_already_granted" || code === "consent_not_required") return emit("sent");
    error.value = (code && ERRORS[code]) || "generic";
    if (error.value !== "generic" && error.value !== "rateLimited") emailField.value?.focus();
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <form
    class="flex max-w-xl flex-col gap-4 rounded-card bg-surface p-6 forced-colors:border md:p-8"
    novalidate
    @submit.prevent="submit"
  >
    <UiTextField
      ref="emailField"
      v-model="email"
      type="email"
      name="guardian-email"
      autocomplete="off"
      inputmode="email"
      required
      :label="t('auth.guardian.emailLabel')"
      :hint="t('auth.guardian.hint')"
      :required-label="t('form.required')"
      :error="
        error === 'invalidEmail' || error === 'isStudent' ? t(`auth.guardian.${error}`) : undefined
      "
    />
    <p aria-live="assertive" class="font-medium text-danger">
      {{ error === "rateLimited" || error === "generic" ? t(`auth.guardian.${error}`) : "" }}
    </p>
    <UiButton type="submit" size="lg" block :loading="sending">
      {{ t("auth.guardian.submit") }}
    </UiButton>
  </form>
</template>
