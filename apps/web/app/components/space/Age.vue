<script setup lang="ts">
/**
 * Déclaration d'âge (STU-064, ADR-0005) : mois et année seulement (minimisation), déclarée une
 * seule fois. Irréversible : une relecture précède l'envoi (WCAG 3.3.4). L'API renvoie le
 * profil à jour, qui décide de l'écran suivant.
 */
import { MeResponse } from "@studia/schemas";

const emit = defineEmits<{ declared: [me: MeResponse] }>();

const { t, locale } = useI18n();
const { refresh } = useCurrentUser();

const month = ref("");
const year = ref("");
const monthError = ref<string | undefined>();
const yearError = ref<string | undefined>();
const failed = ref(false);
const reviewing = ref(false);
const saving = ref(false);
const monthField = useTemplateRef<{ focus: () => void }>("monthField");
const yearField = useTemplateRef<{ focus: () => void }>("yearField");
const reviewTitle = useTemplateRef<HTMLElement>("reviewTitle");

const months = computed(() => {
  const format = new Intl.DateTimeFormat(locale.value, { month: "long", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, i) => ({
    value: String(i + 1),
    label: format.format(Date.UTC(2000, i, 1)),
  }));
});

// De 6 à 100 ans, les plus jeunes d'abord : la liste commence près des années des élèves.
const thisYear = new Date().getUTCFullYear();
const years = Array.from({ length: 95 }, (_, i) => {
  const value = String(thisYear - 6 - i);
  return { value, label: value };
});

const chosenDate = computed(
  () => `${months.value[Number(month.value) - 1]?.label ?? ""} ${year.value}`,
);

/** Remet les erreurs à zéro avant d'en afficher une : la même erreur est annoncée à nouveau. */
async function resetErrors() {
  monthError.value = undefined;
  yearError.value = undefined;
  failed.value = false;
  await nextTick();
}

async function review() {
  await resetErrors();
  if (!month.value) monthError.value = t("auth.age.missingMonth");
  if (!year.value) yearError.value = t("auth.age.missingYear");
  if (monthError.value) return monthField.value?.focus();
  if (yearError.value) return yearField.value?.focus();
  reviewing.value = true;
  await nextTick();
  reviewTitle.value?.focus();
}

async function edit() {
  reviewing.value = false;
  await nextTick();
  monthField.value?.focus();
}

async function save() {
  await resetErrors();
  saving.value = true;
  try {
    const response = await $fetch("/v1/me/age", {
      method: "POST",
      body: { birthMonth: Number(month.value), birthYear: Number(year.value) },
    });
    // Âge enregistré : une réponse inattendue ne doit pas faire croire à un échec.
    const parsed = MeResponse.safeParse(response);
    const me = parsed.success ? parsed.data : await refresh().catch(() => null);
    if (me) emit("declared", me);
    else failed.value = true;
  } catch (err) {
    const code = apiErrorCode(err);
    if (code === "age_already_declared") {
      // Déjà déclarée (autre onglet) : le profil à jour décide de la suite.
      const me = await refresh().catch(() => null);
      if (me) return emit("declared", me);
    }
    if (code === "invalid_birth_date") {
      reviewing.value = false;
      yearError.value = t("auth.age.invalid");
      await nextTick();
      yearField.value?.focus();
    } else {
      failed.value = true;
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <header class="flex flex-col gap-4">
      <h1 id="espace-titre" tabindex="-1" class="text-title focus:outline-none">
        {{ t("auth.age.title") }}
      </h1>
      <p class="max-w-[40ch] text-statement">{{ t("auth.age.lead") }}</p>
    </header>

    <form
      class="flex max-w-xl flex-col gap-4 rounded-card bg-surface p-6 forced-colors:border md:p-8"
      novalidate
      @submit.prevent="reviewing ? save() : review()"
    >
      <fieldset class="flex flex-col gap-4" :hidden="reviewing">
        <legend class="sr-only">{{ t("auth.age.legend") }}</legend>
        <div class="grid gap-4 sm:grid-cols-2">
          <UiSelectField
            ref="monthField"
            v-model="month"
            name="birth-month"
            autocomplete="bday-month"
            required
            :label="t('auth.age.month')"
            :required-label="t('form.required')"
            :placeholder="t('auth.age.choose')"
            :options="months"
            :error="monthError"
          />
          <UiSelectField
            ref="yearField"
            v-model="year"
            name="birth-year"
            autocomplete="bday-year"
            required
            :label="t('auth.age.year')"
            :required-label="t('form.required')"
            :placeholder="t('auth.age.choose')"
            :options="years"
            :error="yearError"
          />
        </div>
        <UiButton type="submit" size="lg" block>{{ t("auth.age.submit") }}</UiButton>
      </fieldset>

      <!-- Relecture avant l'envoi : la déclaration ne peut plus être modifiée ensuite. -->
      <div v-if="reviewing" class="flex flex-col gap-4">
        <h2 ref="reviewTitle" tabindex="-1" class="text-statement focus:outline-none">
          {{ t("auth.age.reviewTitle", { date: chosenDate }) }}
        </h2>
        <p class="rounded-control bg-highlight px-3 py-2 text-ink">
          {{ t("auth.age.reviewQuestion") }}
        </p>
        <div class="flex flex-col gap-3 sm:flex-row">
          <UiButton type="submit" size="lg" :loading="saving">
            {{ t("auth.age.reviewConfirm") }}
          </UiButton>
          <UiButton variant="secondary" size="lg" :disabled="saving" @click="edit">
            {{ t("auth.age.reviewEdit") }}
          </UiButton>
        </div>
      </div>

      <!-- Erreur du serveur : région toujours présente, annoncée à son remplissage. -->
      <p aria-live="assertive" class="font-medium text-danger">
        {{ failed ? t("auth.age.generic") : "" }}
      </p>
    </form>
  </div>
</template>
