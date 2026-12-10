# Database schema

## The idea

A **schema** is the blueprint of a database: which tables exist, which columns each has, what kind of value each column holds, and the rules the data must follow. It is decided before any data goes in. Like a spreadsheet's tabs, column headers and validation rules, before anyone types a row.

## Vocabulary

- **Table:** one kind of thing (pages, scans, issues). **Row:** one of them. **Column:** one fact about it.
- **Column type:** text, integer, timestamp, boolean, JSON, enum (a fixed list of allowed values), array.
- **Primary key:** the column that uniquely identifies each row (here a random UUID).
- **Foreign key:** a column that points to a row in another table. The database refuses links to rows that don't exist, and `ON DELETE CASCADE` deletes the children with the parent.
- **Constraint:** a rule the database enforces: `NOT NULL` (required), `UNIQUE`, foreign keys, enums.
- **Index:** a sorted lookup structure that makes certain queries fast, at the cost of a little space and slower writes. A **partial index** only covers rows matching a condition.
- **Relationship:** one-to-many (one page has many scans) is the most common; many-to-many needs a linking table.
- **Normalisation:** store each fact once and link to it, rather than copying it into many rows.
- **Migration:** a versioned script that changes the schema (add a table, a column, an index). Applied in order, recorded by the database.

Other meanings you'll meet: in PostgreSQL a *schema* is also a namespace that groups tables (`public` is the default); in application code a *schema* often means a description of valid input (a validation schema).

## Questions to ask when designing one

- What are the things (tables), and how do they relate (one-to-many, many-to-many)?
- Which facts can never be missing, and which values are allowed? Make the database enforce it, not just the code.
- What will the app ask most often? Index for those questions.
- What happens to the children when a parent is deleted?
- Does this need its own table, or is it only ever read together with its parent (then a JSON column may do)?

## How this project uses it

- `packages/db/src/schema.ts` defines three tables: **pages → scans → issues**, each one-to-many.
- A **page** is a normalised URL with a `UNIQUE` constraint, so repeat scans of the same page share one history.
- A **scan** is both a queue job and its results (see [job-queues.md](job-queues.md)). Status and impact are **enums**, so impossible values can't be stored.
- An issue's element examples are a **JSON column**: they're only shown with their issue, never searched alone.
- Two indexes match the app's two most frequent questions: a **partial index** on queued scans ("next job?") and `(page_id, queued_at DESC)` ("this page's history, newest first").
- Drizzle turns schema changes into SQL **migrations** in `packages/db/drizzle/`, which are committed and reviewed (see [orms-and-migrations.md](orms-and-migrations.md)).
