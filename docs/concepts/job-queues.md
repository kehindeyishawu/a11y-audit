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

## How this project uses it

- **The queue is a `jobs` table in PostgreSQL (Neon)**, claimed with `FOR UPDATE SKIP LOCKED`. No Redis: one fewer service on a small server.
- **Concurrency is one scan at a time**, because a headless browser uses most of a 1 GB server's memory.
- **The web app notifies the worker** when it adds a job, with a slow fallback check as a safety net. Neon's free tier sleeps when idle and has a monthly compute budget, so frequent polling would keep it awake around the clock.
- Each job ends as `done` or `failed`, with the error stored. Scans have hard time limits, and a fresh browser context is used for each scan.
