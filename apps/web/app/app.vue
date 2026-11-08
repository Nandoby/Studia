<script setup lang="ts">
useDocumentLocale();
// Thème posé au niveau de l'app (et non du layout) : toute page en bénéficie, même sans layout.
useTheme();
</script>

<template>
  <!-- Annonce le titre de la nouvelle page aux lecteurs d'écran (4.1.3). -->
  <NuxtRouteAnnouncer />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
