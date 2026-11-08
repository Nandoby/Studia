import { sql } from "drizzle-orm";
import { pgRole } from "drizzle-orm/pg-core";

/**
 * Rôle applicatif soumis à la RLS. Créé par la migration 0000 (idempotente) ;
 * `existing()` empêche drizzle-kit de générer un CREATE ROLE.
 * L'API exécute chaque requête « au nom d'un utilisateur » via `withUser()`, qui fait
 * `SET LOCAL ROLE studia_app` et positionne `app.user_id`.
 */
export const appRole = pgRole("studia_app").existing();

/**
 * Rôle de connexion du module identity (Better Auth). Créé par la migration 0003.
 * Accès limité aux tables d'authentification et à la création encadrée des comptes.
 */
export const authRole = pgRole("studia_auth").existing();

/** Identifiant de l'utilisateur courant, ou NULL hors contexte `withUser()`. */
export const currentUserId = sql`nullif(current_setting('app.user_id', true), '')::uuid`;
