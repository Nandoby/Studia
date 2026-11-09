/** Pages réservées aux visiteurs (connexion) : un élève déjà connecté va vers son espace. */
export default defineNuxtRouteMiddleware(async () => {
  const user = await useCurrentUser().ensure();
  if (user) return navigateTo(useLocalePath()("/espace"));
});
