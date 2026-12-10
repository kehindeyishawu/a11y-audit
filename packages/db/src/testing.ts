import { sql } from "drizzle-orm";
import pg from "pg";
import { createDatabase, type Database } from "./client.ts";
import { runMigrations } from "./migrate.ts";

// Test helper: gives each test suite its own freshly migrated database on the
// local Docker PostgreSQL, so tests never touch development data and can't
// interfere with each other.

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://a11y:a11y@localhost:5432/postgres";

export interface TestDatabase extends Database {
  /** Empties every table (fast reset between tests). */
  reset(): Promise<void>;
}

export async function createTestDatabase(name: string): Promise<TestDatabase> {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error("Test database names: lowercase letters, digits, _ only");

  const admin = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(
      `Can't reach the test PostgreSQL at ${ADMIN_URL.replace(/:[^:@]*@/, ":***@")}. ` +
        `Start it with: npm run db:up   (${error instanceof Error ? error.message : error})`,
    );
  }
  try {
    // Drop and recreate, so every run starts from exactly the migrations.
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }

  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const database = createDatabase(url.href);
  await runMigrations(database.db);

  return {
    ...database,
    reset: async () => {
      await database.db.execute(sql.raw("TRUNCATE pages, scans, issues, submissions CASCADE"));
    },
  };
}
