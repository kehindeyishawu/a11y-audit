import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Db } from "./client.ts";

// Applies every migration in drizzle/ that this database hasn't had yet.
// Drizzle records applied migrations in its own table (drizzle.__drizzle_migrations),
// so running this twice is safe: the second run does nothing.
export const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder });
}
