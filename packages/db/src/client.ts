import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";

// Opens a connection to PostgreSQL. The same code talks to the local Docker
// database and to Neon: only the DATABASE_URL differs.
//
// A Pool keeps a few connections open and lends them out, because opening a
// new connection for every query is slow (especially to a remote database).

export type Db = NodePgDatabase<typeof schema>;

export interface Database {
  db: Db;
  /** Closes all connections. Call on shutdown so the process can exit cleanly. */
  close(): Promise<void>;
}

export function createDatabase(connectionString: string, options: { maxConnections?: number } = {}): Database {
  const pool = new Pool({
    connectionString,
    max: options.maxConnections ?? 5, // free-tier databases allow few connections; we need few
    idleTimeoutMillis: 30_000, // close idle connections, so a sleeping Neon database can stay asleep
  });
  // Without this, a dropped idle connection (e.g. the database restarting)
  // would crash the whole process with an "unhandled error".
  pool.on("error", (error) => console.error(JSON.stringify({ level: "error", msg: "database pool error", error: error.message })));

  const db = drizzle({ client: pool, schema, casing: "snake_case" });
  return { db, close: () => pool.end() };
}

/** Reads DATABASE_URL, with a clear message if it's missing. */
export function databaseUrlFromEnv(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env (local Docker database) or set it in the environment.",
    );
  }
  return url;
}
