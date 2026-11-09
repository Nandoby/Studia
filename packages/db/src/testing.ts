import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { runMigrations } from "./migrate.ts";
import { credentialFromUrl, enableLoginRoles, type LoginRole } from "./roles.ts";

/** Mots de passe de dev par défaut (identiques à .env.example). */
const DEFAULT_PASSWORDS: Record<LoginRole, string> = {
  studia_api: "studia_api_dev",
  studia_auth: "studia_auth_dev",
};

function passwordFor(role: LoginRole, env: NodeJS.ProcessEnv): string {
  const url = role === "studia_api" ? env.API_DATABASE_URL : env.AUTH_DATABASE_URL;
  return url ? credentialFromUrl(url).password : DEFAULT_PASSWORDS[role];
}

/** Clé du verrou consultatif qui sérialise la préparation des bases de test. */
const TEST_SETUP_LOCK = 7_301_037;

export interface TestDatabase {
  /** URL propriétaire de la base temporaire (données de test, hors RLS). */
  ownerUrl: string;
  /** URL de la base temporaire pour un rôle de connexion (studia_api, studia_auth). */
  urlAs(role: LoginRole): string;
  drop(): Promise<void>;
}

/**
 * Crée une base jetable migrée et active les rôles de connexion. Usage tests uniquement.
 * `baseUrl` : URL propriétaire de la base principale (DATABASE_URL).
 */
export async function createTestDatabase(
  baseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<TestDatabase> {
  const name = `studia_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const admin = postgres(baseUrl, { max: 1, onnotice: () => {} });
  await admin`create database ${admin(name)}`;

  const owner = new URL(baseUrl);
  owner.pathname = `/${name}`;
  const ownerUrl = owner.toString();
  const passwords = {
    studia_api: passwordFor("studia_api", env),
    studia_auth: passwordFor("studia_auth", env),
  };

  // Les rôles sont globaux au cluster : deux suites qui migrent en parallèle (fichiers Vitest,
  // packages db et api sous Turbo) se disputeraient le même CREATE ROLE. Verrou consultatif
  // de session sur la base principale : migrations et activation des rôles une à la fois.
  const lock = await admin.reserve();
  await lock`select pg_advisory_lock(${TEST_SETUP_LOCK})`;
  try {
    await runMigrations(ownerUrl);
    await enableLoginRoles(baseUrl, [
      { role: "studia_api", password: passwords.studia_api },
      { role: "studia_auth", password: passwords.studia_auth },
    ]);
  } finally {
    await lock`select pg_advisory_unlock(${TEST_SETUP_LOCK})`;
    lock.release();
  }

  return {
    ownerUrl,
    urlAs(role) {
      const url = new URL(ownerUrl);
      url.username = role;
      url.password = passwords[role];
      return url.toString();
    },
    async drop() {
      try {
        await admin`drop database if exists ${admin(name)} with (force)`;
      } finally {
        await admin.end();
      }
    },
  };
}
