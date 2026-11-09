import { relayTo } from "../../../lib/relay.ts";

// Better Auth (connexion, lien magique, déconnexion), servi par l'API (ADR-0007).
export default relayTo("/api/auth");
