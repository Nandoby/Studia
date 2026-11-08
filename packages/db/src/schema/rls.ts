import { sql } from "drizzle-orm";
import { pgRole } from "drizzle-orm/pg-core";

/**
 * Rôle applicatif soumis à la RLS. Créé par la migration 0000 (idempotente) ;
 * `existing()` empêche drizzle-kit de générer un CREATE ROLE.
 * L'API exécute chaque requête « au nom d'un utilisateur » via `withUser()`, qui fait
 * `SET LOCAL ROLE studia_app` et positionne `app.user_id`.
 */
export const appRole = pgRole("studia_app").existing();

/** Identifiant de l'utilisateur courant, ou NULL hors contexte `withUser()`. */
export const currentUserId = sql`nullif(current_setting('app.user_id', true), '')::uuid`;
