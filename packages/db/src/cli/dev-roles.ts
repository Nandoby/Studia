// Point d'entrée `pnpm db:dev-roles` (poste de dev uniquement, ADR-0004).
import { credentialFromUrl, enableLoginRoles } from "../roles.ts";

if (process.env.NODE_ENV === "production") {
  console.error("db:dev-roles est réservé au développement.");
  process.exit(1);
}
const { DATABASE_URL, API_DATABASE_URL, AUTH_DATABASE_URL } = process.env;
if (!DATABASE_URL || !API_DATABASE_URL || !AUTH_DATABASE_URL) {
  console.error("DATABASE_URL, API_DATABASE_URL et AUTH_DATABASE_URL requis (voir .env.example).");
  process.exit(1);
}
await enableLoginRoles(DATABASE_URL, [
  credentialFromUrl(API_DATABASE_URL),
  credentialFromUrl(AUTH_DATABASE_URL),
]);
console.log("Rôles studia_api et studia_auth activés.");
