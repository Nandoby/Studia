import { createDb, rateLimits } from "@studia/db";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Tous les tests partent de 127.0.0.1 : sans remise à zéro, la limite de 5 liens magiques par
 * 10 minutes et par IP (ADR-0004) bloquerait les exécutions répétées. Base locale ou de CI
 * uniquement : refus de toucher une base distante (préproduction…).
 */
export default async function globalSetup() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL requis pour les tests E2E (voir .env.example)");
  if (!LOCAL_HOSTS.has(new URL(url).hostname)) {
    throw new Error("Tests E2E : DATABASE_URL doit désigner une base locale (localhost).");
  }
  const owner = createDb(url, { max: 1 });
  try {
    await owner.db.delete(rateLimits);
  } finally {
    await owner.close();
  }
}
