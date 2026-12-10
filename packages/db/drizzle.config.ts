import { defineConfig } from "drizzle-kit";

// Settings for drizzle-kit, the command-line tool that compares schema.ts with
// the last migration and writes a new SQL migration file for the difference.
//
//   npm run db:generate   after changing schema.ts: writes drizzle/NNNN_name.sql
//   npm run db:migrate    applies any migrations the database hasn't had yet
//
// Generated files in drizzle/ are committed and reviewed like code: they are
// exactly what will run against the live database.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle",
  // camelCase names in TypeScript (queuedAt) become snake_case in SQL (queued_at),
  // the usual PostgreSQL style. Must match the setting in client.ts.
  casing: "snake_case",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://a11y:a11y@localhost:5432/a11y_audit" },
});
