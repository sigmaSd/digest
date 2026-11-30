# locallamatop

Archives r/LocalLLaMA posts and their comments into SQLite. The first run reaches back a week; every
run after that adds only what is new.

```
pnpm start                 # first run: 7 days back, then the last 36 h again
pnpm start -- --days 30    # a longer first backfill
```

## Why an archive

Reddit refuses this machine — the site, `reddit.com/...json`, `api.reddit.com`, RSS and every mirror
tried answer 403 or a bot challenge. [Arctic Shift](https://arctic-shift.photon-reddit.com) serves the
same records (a minute or two behind) with a query API, and is what this uses. PullPush was the other
candidate, but its archive stopped in October.

## What a run does

1. **Posts** — from `min(watermark − 1 h, now − refresh)` to now, oldest first, 100 per page. A first
   run starts `--days` back instead.
2. **Comments** — the same range, flat (each row keeps `link_id` and `parent_id`, enough to rebuild a
   thread).
3. **Missing threads** — a comment can point at a post older than the window; those posts are fetched
   by id so no comment is orphaned.

Everything is an upsert keyed by Reddit id. The last `--refresh-hours` (default 36) is read again on
every run because Arctic Shift archives a post or comment at score 1 and fills in the real score over
about 36 hours; re-reading keeps the numbers honest without duplicating rows. Pass
`--refresh-hours 0` to skip that and only add new items.

The high-water marks live in the `meta` table and move after each committed page, so an interrupted
backfill resumes where it stopped. A rate-limited request is retried with backoff (honouring
`X-RateLimit-Reset`), not dropped.

## Options

| Flag | Default | Meaning |
|---|---|---|
| `--days N` | `7` | first run: how far back to backfill |
| `--refresh-hours N` | `36` | every run: re-read this much recent history for scores (`0` disables) |
| `--db PATH` | `data/reddit.db` | where the archive lives |
| `--quiet` | off | only the final report |

`data/` is gitignored.

## What is stored

```sql
posts(id, created_utc, author, title, selftext, url, flair, score, num_comments, fetched_utc)
comments(id, link_id, parent_id, author, body, created_utc, score, fetched_utc)
meta(key, value)   -- posts_through, comments_through
```

Timestamps are epoch seconds, UTC. `link_id` is `t3_<post id>`; a comment's `parent_id` is either the
post (`t3_…`) or another comment (`t1_…`).

A week is roughly 650 posts and 18k comments (~10 MB of database); a month is ~2,700 posts and ~77k
comments (~35 MB). The first week takes about five minutes; later runs a minute or two.

## For analysis

```sql
-- this week's most discussed threads
SELECT id, title, score, num_comments FROM posts
WHERE created_utc > unixepoch() - 7*86400
ORDER BY num_comments DESC LIMIT 20;

-- a thread, in order
SELECT author, score, body FROM comments WHERE link_id = 't3_1y9gsrf' ORDER BY created_utc;

-- flatten with depth
WITH RECURSIVE thread(id, parent_id, body, depth) AS (
  SELECT id, parent_id, body, 0 FROM comments WHERE link_id = 't3_1y9gsrf' AND parent_id = 't3_1y9gsrf'
  UNION ALL
  SELECT c.id, c.parent_id, c.body, t.depth + 1 FROM comments c JOIN thread t ON c.parent_id = 't1_' || t.id
)
SELECT * FROM thread ORDER BY id;
```

## Development

```
vp test
vp lint
```

`node:sqlite` is built in; there are no runtime dependencies.
