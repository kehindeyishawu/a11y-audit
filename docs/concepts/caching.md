# Caching

**Core idea:** keep a copy of something that was expensive to get, closer to where it's needed, so the next request is faster and cheaper. The price is freshness: a copy can be out of date the moment the original changes. Every caching decision comes down to *how stale is acceptable, and how will I know when to throw the copy away?*

## Vocabulary

| Term | Meaning |
|---|---|
| Hit / miss | The copy was there and used / it wasn't, so the original had to be fetched |
| Key | What identifies a copy (a URL, "user 42's profile"). Wrong keys cause the worst bugs, such as one user seeing another's data |
| TTL | Time to live: how long a copy counts as fresh |
| Invalidation | Deliberately throwing a copy away because the original changed. The hard part |
| Eviction | Removing items when the cache is full, often the least recently used (LRU) |

## The layers

A request stops at the first layer holding a fresh copy:

```
Browser cache → CDN / edge cache → server → app cache (e.g. Redis) → database (its own cache)
  (private)       (shared)
```

- **Browser cache.** Files kept on the visitor's device. Controlled by the server's `Cache-Control` header: `max-age=…, immutable` (keep it, don't ask again), `no-cache` (keep it but check first; the server can answer `304 Not Modified`), `no-store` (never keep it), `private` (browser only, not shared caches). Build tools put a hash in file names (`app.3f9a2c.js`), so a changed file gets a new URL. That makes long caching safe; this is called cache busting.
- **CDN cache.** Servers around the world keep copies near visitors. One copy serves everyone, so personalised pages must never be cached there. Invalidated by TTL or a purge.
- **Application cache.** Results the server computed or fetched. Either in the process's memory (fastest, lost on restart, separate per copy of the app) or in a shared cache server such as Redis or Memcached (shared and survives app restarts, but one more service to run).
- **Database cache.** PostgreSQL keeps frequently used data in memory automatically. Materialized views store the result of an expensive query until refreshed.
- **Less obvious caches.** DNS answers are cached for their TTL (why DNS changes "take time to propagate"). Pre-rendering pages at build time is caching in advance. CI pipelines cache dependencies between runs.

## Common patterns

- **Cache-aside:** look in the cache; on a miss, read the database, store the result with a TTL, return it; delete the key when the data changes.
- **Write-through:** update the cache at the same time as the database.
- **Stale-while-revalidate:** serve the slightly old copy immediately and refresh it in the background.

## Questions to ask before adding a cache

1. Is this actually slow or expensive? Measure first.
2. Who may share the copy: everyone, one user, or nobody?
3. How stale may it be?
4. How will it be invalidated: TTL, purge, deleting a key, or a new URL?
5. What is the key, and could two different things end up under the same one?

## How this project uses it

- **No Redis, on purpose.** The expensive operation is a scan. Its results are stored in PostgreSQL and never recomputed, so the stored results already act as the cache. Dashboard queries are small, and PostgreSQL's own memory cache handles them. On a server with about 1 GB of RAM, Redis would take memory the browser needs.
- Next.js gives built files hashed names, so browsers can cache them long-term.
- Public result pages can carry `Cache-Control` headers, and CloudFront can cache them.
- GitHub Actions will cache dependencies between pipeline runs (M4).
- **Shared results (built 2026-12-11).** A visitor who submits a page that finished scanning less than 10 minutes ago gets that result instead of a new scan: the database row *is* the cached answer, the page's URL is the key, and 10 minutes is the TTL. Applying the questions above: *who may share it?* everyone, because a result holds nothing about who asked; *how stale may it be?* 10 minutes, and the page says how old the result is; *invalidation:* "Scan again now" skips the cache for someone who has just fixed their site. Only successful results are reused, never failures. Owner scans never come from the cache, because they form the public history.
