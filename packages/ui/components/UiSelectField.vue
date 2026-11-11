<script setup lang="ts">
import { computed, useId, useTemplateRef } from "vue";

/**
 * Liste déroulante native (STU-064) : mêmes règles que UiTextField (libellé visible, aide et
 * erreur reliées, mention « obligatoire »). Native pour le sélecteur du téléphone et les
 * lecteurs d'écran.
 */
defineOptions({ inheritAttrs: false });

export interface SelectOption {
  value: string;
  label: string;
}

const props = withDefaults(
  defineProps<{
    label: string;
    options: SelectOption[];
    /** Première option vide (« Choisis… »), fournie par l'i18n. */
    placeholder?: string;
    hint?: string;
    error?: string;
    required?: boolean;
    requiredLabel?: string;
    disabled?: boolean;
    name?: string;
    autocomplete?: string;
  }>(),
  { required: false, disabled: false },
);

const model = defineModel<string>({ default: "" });

const id = useId();
const hintId = `${id}-hint`;
const errorId = `${id}-error`;

const select = useTemplateRef<HTMLSelectElement>("select");
defineExpose({ focus: () => select.value?.focus() });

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
    <select
      v-bind="$attrs"
      :id="id"
      ref="select"
      v-model="model"
      :name="name"
      :autocomplete="autocomplete"
      :required="required"
      :disabled="disabled"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy"
      class="min-h-11 rounded-control border bg-surface px-3 text-ink disabled:opacity-55"
      :class="error ? 'border-danger border-2' : 'border-border-strong'"
    >
      <option v-if="placeholder" value="" disabled>{{ placeholder }}</option>
      <option v-for="option in options" :key="option.value" :value="option.value">
        {{ option.label }}
      </option>
    </select>
    <p :id="errorId" class="text-sm font-medium text-danger" aria-live="polite">
      {{ error ?? "" }}
    </p>
  </div>
</template>
