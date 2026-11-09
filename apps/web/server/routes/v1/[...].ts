import { relayTo } from "../../lib/relay.ts";

// Routes métier de l'API (/v1/me…), relayées depuis le site (ADR-0007).
export default relayTo("/v1");
