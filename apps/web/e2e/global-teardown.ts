import globalSetup from "./global-setup.ts";

/**
 * Après les tests, les compteurs de limite de débit sont vidés : sinon, en local, la connexion
 * en développement (même IP, limite normale de 5 liens magiques) serait bloquée 10 minutes.
 */
export default globalSetup;
