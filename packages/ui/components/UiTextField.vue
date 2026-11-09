<script setup lang="ts">
import { computed, useId, useTemplateRef } from "vue";

// Les attributs libres (placeholder, maxlength, aria-*…) vont au champ, pas au conteneur.
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    /** Libellé visible, toujours présent (3.3.2). */
    label: string;
    type?: "text" | "email" | "number" | "search" | "url" | "tel" | "password";
    hint?: string;
    /** Message d'erreur : marque le champ invalide et lui est associé. */
    error?: string;
    required?: boolean;
    /** Mention visible du caractère obligatoire (ex. « obligatoire »), fournie par l'i18n. */
    requiredLabel?: string;
    disabled?: boolean;
    name?: string;
    autocomplete?: string;
    inputmode?: "text" | "email" | "numeric" | "decimal" | "search" | "url" | "tel";
  }>(),
  { type: "text", required: false, disabled: false },
);

const model = defineModel<string>({ default: "" });

const id = useId();
const hintId = `${id}-hint`;
const errorId = `${id}-error`;

const input = useTemplateRef<HTMLInputElement>("input");
/** Pour renvoyer le focus sur le champ (erreur de saisie, retour au formulaire). */
defineExpose({ focus: () => input.value?.focus() });

const describedBy = computed(
  () =>
    [props.hint ? hintId : null, props.error ? errorId : null].filter(Boolean).join(" ") ||
    undefined,
);
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <label :for="id" class="font-medium text-ink">
      {{ label }}
      <span v-if="required && requiredLabel" class="font-normal text-ink-muted"
        >({{ requiredLabel }})</span
      >
    </label>
    <p v-if="hint" :id="hintId" class="text-sm text-ink-muted">{{ hint }}</p>
    <input
      v-bind="$attrs"
      :id="id"
      ref="input"
      v-model="model"
      :type="type"
      :name="name"
      :autocomplete="autocomplete"
      :inputmode="inputmode"
      :required="required"
      :disabled="disabled"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy"
      class="min-h-11 rounded-control border bg-surface px-3 text-ink placeholder:text-ink-muted disabled:opacity-55"
      :class="error ? 'border-danger border-2' : 'border-border-strong'"
    />
    <!-- Région toujours présente pour que l'erreur soit annoncée à son apparition. -->
    <p :id="errorId" class="text-sm font-medium text-danger" aria-live="polite">
      {{ error ?? "" }}
    </p>
  </div>
</template>
