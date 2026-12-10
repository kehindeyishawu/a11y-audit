# ORMs, query builders and migrations

**Core idea:** application code needs to read and write database tables. You can write raw SQL strings, or use a library that turns TypeScript into SQL and checks your queries against the table structure, so a typo in a column name fails at compile time instead of in production. Separately, the table structure itself changes over time, and **migrations** are how those changes are applied safely to every copy of the database.

## Vocabulary

| Term | Meaning |
|---|---|
| ORM | Object-relational mapper: maps tables to objects and hides most SQL (Prisma, Sequelize) |
| Query builder | Builds SQL from code that looks like SQL, with type checking (Kysely, Drizzle) |
| Schema | The definition of tables, columns, types, keys and indexes |
| Migration | A versioned file describing one change to the schema, e.g. "add column `score` to `scans`" |
| Migration history | A table inside the database recording which migrations have already been applied |

## The options compared

| | Prisma | Drizzle | Kysely | Sequelize |
|---|---|---|---|---|
| Type | Full ORM | Schema + query builder + migrations | Query builder only | Classic ORM |
| Tables defined in | `schema.prisma` (its own language) | TypeScript | A TypeScript type you write, or generate from the database | Model classes |
| Queries | Own API (`findMany`) | SQL-like | Almost exactly SQL | Own API (`findAll`) |
| Migrations | Generated | Generated (`drizzle-kit`) | Written by hand | Written by hand, mostly |
| TypeScript | Excellent | Excellent | Excellent | Weaker (built for JavaScript first) |
| Weight | Heavier, with a generate step | Light | Very light | Medium |

## Migrations in a team

A migration has two steps:

1. **Writing it:** creating the file that describes the change.
2. **Applying it:** running it once, in order, against each database (local, staging, production). The migration-history table records what has run.

Teams always automate **step 2**: migrations are committed as numbered files, reviewed in pull requests, and the deploy pipeline applies them. Tools differ in **step 1**. Some generate the file from schema changes (Prisma, Drizzle), and with others you write it by hand (Kysely). Generated migrations still have to be read before merging: a generator can't always tell "rename this column" from "drop it and create a new one", and the second loses data.

## Questions to ask about a schema change

1. Does it lose data (dropping or renaming columns, changing types)?
2. Can the running app keep working while it's applied? Changes that break the running app usually need several smaller steps.
3. Can it be undone?
4. Will it lock a large table for a long time?

## How this project uses it

- **Drizzle.** The schema lives in TypeScript in `packages/db` and is the single source of truth for both the web app and the worker.
- Schema changes produce migration files with `drizzle-kit`. They are committed and reviewed like code, and from M4 the CI/CD pipeline applies them automatically on deploy.
- Most queries use Drizzle's SQL-like builder. The job queue's claim query (`FOR UPDATE SKIP LOCKED`) is written as raw SQL through Drizzle's `sql` helper (see [job-queues.md](job-queues.md)).
- Chosen over Kysely (closer to SQL, but hand-written migrations), Prisma (hides SQL more, heavier) and Sequelize (weaker TypeScript support).
- **What happened in practice (2026-12-10):**
  - *Generated migrations are a draft.* For a new column on a table that already had rows (`issues.kind`), drizzle-kit wrote `ADD COLUMN ... NOT NULL` with no value, which fails on existing rows, and it couldn't know how to classify old data or recalculate old scores. That part was written by hand (`drizzle/0001_issue_kind.sql`). No tool can work out a backfill: it's a business rule. A brand-new table (`submissions`) needed no edits.
  - *Raw SQL inside Drizzle needs full table names.* In a subquery, `${scans.id}` printed as a bare `id`, which PostgreSQL matched to the inner table, so a count was always 0. A test caught it. Kysely's builder would likely have avoided this one, but it would mean writing every migration by hand; staying with Drizzle.
