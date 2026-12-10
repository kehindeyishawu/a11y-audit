// npm run db:migrate: bring the database at DATABASE_URL up to date.
import { createDatabase, databaseUrlFromEnv } from "./client.ts";
import { runMigrations } from "./migrate.ts";

const { db, close } = createDatabase(databaseUrlFromEnv(), { maxConnections: 1 });
try {
  await runMigrations(db);
  console.log("Migrations applied: the database is up to date.");
} catch (error) {
  console.error("Migration failed:", error instanceof Error ? error.message : error);
  console.error("Is the database running? Locally: npm run db:up");
  process.exitCode = 1;
} finally {
  await close();
}
