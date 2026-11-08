import postgres from "postgres";

/** Rôles de connexion créés NOLOGIN par la migration 0003 (ADR-0004). */
export const LOGIN_ROLES = ["studia_api", "studia_auth"] as const;
export type LoginRole = (typeof LOGIN_ROLES)[number];

export interface RoleCredential {
  role: LoginRole;
  password: string;
}

function isLoginRole(name: string): name is LoginRole {
  return (LOGIN_ROLES as readonly string[]).includes(name);
}

/** Lit le rôle et le mot de passe d'une URL de connexion (`API_DATABASE_URL`…). */
export function credentialFromUrl(url: string): RoleCredential {
  const parsed = new URL(url);
  const role = decodeURIComponent(parsed.username);
  const password = decodeURIComponent(parsed.password);
  if (!isLoginRole(role)) {
    throw new Error(
      `Rôle de connexion inattendu « ${role} » (attendu : ${LOGIN_ROLES.join(", ")})`,
    );
  }
  if (password.length < 8) {
    throw new Error(`Mot de passe trop court pour ${role} (8 caractères minimum)`);
  }
  return { role, password };
}

/**
 * Donne LOGIN et un mot de passe aux rôles de connexion. Réservé au poste de dev, à la CI et
 * aux tests : en production, l'exploitation gère les secrets. `ownerUrl` doit pointer sur
 * la base principale (verrou consultatif partagé entre exécutions concurrentes des tests).
 */
export async function enableLoginRoles(
  ownerUrl: string,
  creds: RoleCredential[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  // Mots de passe de dev publics : jamais sur un cluster distant sans accord explicite.
  const host = new URL(ownerUrl).hostname;
  const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(host);
  if (!local && env.STUDIA_ALLOW_REMOTE_DEV_ROLES !== "1") {
    throw new Error(
      `Refus d'activer les rôles de connexion sur l'hôte distant « ${host} » ` +
        "(STUDIA_ALLOW_REMOTE_DEV_ROLES=1 pour forcer).",
    );
  }
  const client = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  try {
    await client.begin(async (tx) => {
      // ALTER ROLE concurrents (tests en parallèle) → « tuple concurrently updated ».
      await tx`select pg_advisory_xact_lock(hashtext('studia:login-roles'))`;
      for (const { role, password } of creds) {
        if (!isLoginRole(role)) throw new Error(`Rôle refusé : ${role}`);
        // ALTER ROLE n'accepte pas de paramètre : échappement fait par Postgres (%I, %L).
        const [row] = await tx<{ stmt: string }[]>`
          select format('ALTER ROLE %I LOGIN PASSWORD %L', ${role}::text, ${password}::text) as stmt`;
        if (!row) throw new Error("format() n'a rien renvoyé");
        await tx.unsafe(row.stmt);
      }
    });
  } finally {
    await client.end();
  }
}
