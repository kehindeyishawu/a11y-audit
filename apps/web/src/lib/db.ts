import "server-only";
import { createDatabase, databaseUrlFromEnv, type Database } from "@a11y-audit/db";

// One database connection pool for the whole web app.
//
// In development, Next.js reloads modules on every code change; without the
// globalThis cache each reload would open a new pool and the old connections
// would pile up until PostgreSQL refuses more.
const globalForDb = globalThis as unknown as { a11yDatabase?: Database };

export function getDb() {
  globalForDb.a11yDatabase ??= createDatabase(databaseUrlFromEnv());
  return globalForDb.a11yDatabase.db;
}
