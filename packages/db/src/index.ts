export * from "./schema/index.ts";
export { createDb, withUser, type Db, type Tx } from "./client.ts";
export { LOGIN_ROLES, type LoginRole } from "./roles.ts";
// Opérateurs réexportés : les apps n'importent pas drizzle-orm directement (une seule copie
// des types, même quand une dépendance tire une autre variante de drizzle-orm).
export { and, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
