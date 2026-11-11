<script setup lang="ts">
import { useId } from "vue";

export type ThemePreference = "system" | "light" | "dark";

defineProps<{
  /** Légende du groupe (lue par les lecteurs d'écran, masquée visuellement). */
  legend: string;
  labels: Record<ThemePreference, string>;
}>();

const model = defineModel<ThemePreference>({ default: "system" });
const name = useId();
const OPTIONS: ThemePreference[] = ["system", "light", "dark"];
</script>

<template>
  <fieldset
    class="inline-flex gap-1 rounded-card border border-transparent bg-paper p-1 text-ink [--focus:var(--ink)]"
  >
    <legend class="sr-only">{{ legend }}</legend>
    <label
      v-for="option in OPTIONS"
      :key="option"
      class="relative cursor-pointer rounded-control px-3 py-1.5 text-sm font-medium has-checked:bg-primary has-checked:text-on-primary has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus forced-colors:has-checked:underline forced-colors:has-checked:decoration-2 forced-colors:has-checked:underline-offset-4 forced-colors:has-checked:outline-2 forced-colors:has-checked:outline-[Highlight]"
    >
      <input
        v-model="model"
        type="radio"
        class="sr-only"
        :name="name"
        :value="option"
        :data-option="option"
      />
      {{ labels[option] }}
    </label>
  </fieldset>
</template>
