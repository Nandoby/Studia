<script setup lang="ts">
// Espace connecté minimal (STU-067). STU-064 y ajoutera l'orientation selon `access`
// (déclaration d'âge, attente du consentement parental).
definePageMeta({ middleware: "auth" });

const { t } = useI18n();
const localePath = useLocalePath();
const { user, clear, refresh } = useCurrentUser();

useSeoMeta({ title: () => t("auth.space.metaTitle"), robots: "noindex" });

const signingOut = ref(false);
const signOutFailed = ref(false);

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
  <section class="flex flex-col items-start gap-6 py-6">
    <h1 class="text-4xl font-semibold">{{ t("auth.space.title") }}</h1>
    <p v-if="user" class="text-lg">{{ t("auth.space.signedInAs", { email: user.email }) }}</p>
    <UiButton variant="secondary" :loading="signingOut" @click="signOut">
      {{ t("auth.space.signOut") }}
    </UiButton>
    <!-- Région toujours présente (annoncée à son remplissage), comme les erreurs de UiTextField. -->
    <p aria-live="assertive" class="text-sm font-medium text-danger empty:hidden">
      {{ signOutFailed ? t("auth.space.signOutError") : "" }}
    </p>
  </section>
</template>
