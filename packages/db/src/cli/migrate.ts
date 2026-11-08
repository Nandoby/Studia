// Point d'entrée `pnpm db:migrate`. Séparé de migrate.ts : un garde
// `argv[1] === import.meta.url` deviendrait vrai une fois le module bundlé dans l'API.
import { runMigrations } from "../migrate.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL manquant (voir .env.example).");
  process.exit(1);
}
await runMigrations(url);
console.log("Migrations appliquées.");
