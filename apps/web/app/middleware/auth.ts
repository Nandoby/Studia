/** Pages réservées aux élèves connectés : sinon, vers la connexion. */
export default defineNuxtRouteMiddleware(async () => {
  const session = useCurrentUser();
  let user = await session.ensure();
  // Côté client, un « pas de session » en cache peut dater d'avant une connexion : on revérifie.
  if (!user && import.meta.client) user = await session.refresh();
  if (!user) return navigateTo(useLocalePath()("/connexion"));
});
