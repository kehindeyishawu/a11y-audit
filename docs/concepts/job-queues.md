# Job queues

**Core idea:** some work is too slow or too heavy to do while someone waits for a web page, such as sending emails, resizing videos or, here, scanning a website in a real browser. Instead, the web app records a **job** and answers immediately, and a separate **worker** process picks jobs up and does them in the background, at a pace the server can handle.

## Vocabulary

| Term | Meaning |
|---|---|
| Producer | What adds jobs (here, the web app) |
| Consumer / worker | What takes jobs and does them |
| Claiming | A worker marking a job as its own so no other worker takes it |
| Concurrency | How many jobs run at the same time |
| Retry / backoff | Trying a failed job again, waiting longer each time |
| Dead letter | A job that failed too many times, set aside for a person to look at |
| Idempotent | Safe to run twice with the same result. Important, because a crash mid-job can cause a rerun |

## Why use a queue

- **Responsiveness:** the page answers in milliseconds instead of waiting 5–30 seconds.
- **Protection:** the worker sets the pace (here, one scan at a time), so a burst of submissions can't overload the server.
- **Reliability:** jobs are stored, so a crash or restart doesn't lose them; failed jobs can be retried or recorded with the reason.
- **Separation:** the slow, risky part (a browser loading unknown pages) runs in its own process.

## Ways to build one

- **Dedicated queue systems:** RabbitMQ, Amazon SQS, Kafka (event streams).
- **Redis-based libraries:** for example BullMQ.
- **A table in the database you already have:** simplest to run; fine for modest job rates.

## Claiming a job safely in PostgreSQL

```sql
UPDATE jobs SET status = 'running', started_at = now()
WHERE id = (
  SELECT id FROM jobs
  WHERE status = 'queued'
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED   -- lock the row we pick; skip rows another worker has locked
  LIMIT 1
)
RETURNING *;
```

- `FOR UPDATE` locks the selected row until the transaction ends.
- `SKIP LOCKED` makes other workers skip that row instead of waiting for it, so two workers never claim the same job.
- The `UPDATE … RETURNING` marks the job as running and hands it to the worker in one step.

## How a worker learns there's work

- **Polling:** ask the database every few seconds. Simple, but it keeps the database busy even when nothing is happening.
- **Notification:** the producer tells the worker directly, for example with an HTTP call or PostgreSQL's `LISTEN/NOTIFY`, and the worker only checks when told.

## Questions to ask

1. What happens if the worker crashes halfway through a job? Will it be retried, and is that safe?
2. How many jobs may run at once, and what limits that (memory, CPU, rate limits)?
3. When does a job count as failed for good, and where does the reason go?
4. How do jobs get noticed: polling or notification, and what does that cost?

## Locking and ACID: how `FOR UPDATE SKIP LOCKED` works

**The problem:** two workers ask "oldest queued job?" at the same moment and both get the same job.

- `FOR UPDATE` locks the selected row: other transactions that want to lock or change it must wait until this transaction ends.
- `SKIP LOCKED` tells them not to wait but to skip locked rows and take the next one.

| Two workers claim at once | Result |
|---|---|
| No locking | Both take job 42; it runs twice |
| `FOR UPDATE` | B waits for A, then finds 42 taken; workers queue behind each other |
| `FOR UPDATE SKIP LOCKED` | A takes 42, B immediately takes 43 |

**Inside PostgreSQL:** a row lock is written into the row's own header ("locked by transaction N"), not a separate lock list. Another transaction reaching the row checks whether N is still running; normally it sleeps until N ends, with `SKIP LOCKED` it moves on. The lock is released at commit or rollback.

**Lock versus status:** the claim is one short statement, so the lock lasts milliseconds. During the long scan, the `running` status is what keeps other workers away (they only look at `status = 'queued'`).

**ACID** (Atomicity, Consistency, Isolation, Durability), the guarantees a database gives each transaction:
- **Isolation** is where `SKIP LOCKED` belongs: locks keep concurrent transactions from interfering. It deliberately relaxes isolation (locked rows are treated as invisible), which suits queues but not, say, account balances.
- **Atomicity:** the claim is one statement, and saving results plus issues is one transaction: all or nothing.
- **Consistency:** enums, foreign keys and `UNIQUE` keep data within its rules.
- **Durability:** a committed `running` status survives a crash, which is why stuck scans need recovering.

### Why not a `locked = true` column, and why not let atomicity clean up?

- **Atomicity covers only uncommitted work.** For other workers to see `locked = true` (or `status = 'running'`), it must be committed, because isolation hides uncommitted changes. If the worker crashes later, mid-scan, that transaction finished long ago, and durability keeps the flag set for ever. So a flag set by the app needs recovery code.
- **PostgreSQL's own row lock doesn't have this problem.** It belongs to a transaction (the hidden `xmax` column holds that transaction's number). If the connection dies, the transaction ends and the lock disappears with it.
- **The alternative: one transaction for the whole job.** Lock the job, scan, mark it done, then commit. A crash rolls everything back and frees the job automatically, with no recovery code. Some queue libraries work this way.

| | Commit early (this project) | One long transaction |
|---|---|---|
| Crash cleanup | Our code (`recoverStuckScans`) | Automatic rollback |
| Dashboard can show "running" | Yes | No: the change is uncommitted, so isolation hides it |
| Database connection during a scan | Free | Held for the whole scan |
| Fits a free serverless database (Neon) | Yes | Poorly: keeps compute awake, uses scarce connections, and poolers handle long transactions badly |
| Effect on PostgreSQL's cleanup (vacuum) | None | Long-open transactions delay it |

This project commits early: users see progress, connections stay free, and the price is a few lines of recovery code.

## How this project uses it

- **The queue is the `scans` table in PostgreSQL.** A scan row *is* the job: it starts `queued`, the worker marks it `running`, and it ends `done` (with results) or `failed` (with a reason). No separate jobs table, so a job and its results can't get out of step, and no Redis: one fewer service on a small server.
- **Claiming uses `FOR UPDATE SKIP LOCKED`** in a single `UPDATE ... WHERE id = (SELECT ... LIMIT 1 FOR UPDATE SKIP LOCKED)` statement (`packages/db/src/queue.ts`). A test runs ten claims at once against five jobs and checks each job is taken exactly once.
- **A partial index** (`WHERE status = 'queued'`) holds only waiting scans, so finding the next job stays instant however many finished scans pile up.
- **Concurrency is one scan at a time**, because a headless browser uses most of a 1 GB server's memory.
- **The worker is woken, not constantly polling.** The web app calls `POST /wake` on the worker's internal port after adding a job; the worker also checks at start-up and every 5 minutes as a safety net. Neon's free tier sleeps when idle and has a monthly compute budget, so polling every few seconds would keep it awake around the clock.
- **Crash recovery:** a scan still `running` after 5 minutes is assumed abandoned and goes back in the queue; after 3 attempts it is marked `failed`, so a page that crashes the scanner every time can't loop for ever.
- **Duplicate protection:** submitting a URL that already has a scan waiting or running returns that scan instead of queuing another.
