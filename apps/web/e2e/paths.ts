import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** `.env` de la racine (local) : base et secret d'auth. En CI, l'environnement suffit. */
const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));
// N'écrase pas une variable déjà définie (même règle que `node --env-file`).
if (existsSync(envFile)) process.loadEnvFile(envFile);

const e2eDir = fileURLToPath(new URL("../.e2e/", import.meta.url));
mkdirSync(e2eDir, { recursive: true });

/** Boîte d'envoi de l'API (MAIL_OUTBOX_FILE) : les tests y lisent les liens magiques. */
export const OUTBOX_FILE = `${e2eDir}outbox.jsonl`;
