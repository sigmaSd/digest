# digest

A daily digest of Hacker News and r/LocalLLaMA. It starts as a local SQLite archive of both: the first
run reaches back a week, and every run after that adds only what is new.

```
pnpm start                    # every source: first run 7 days back, then the last 36 h again
pnpm start -- --source hn     # one source (localllama, hn)
pnpm start -- --days 30       # a longer first backfill
```

The plan, from here: rank each day's threads with plain arithmetic (no model deciding what's in), have
any agent CLI (Claude Code, opencode…) summarise them into sections that cite post and comment ids,
then render one HTML page per day with titles, scores and links filled in from the archive, so a model
can never misquote a number. Chatting about an item is an agent opened in this folder, reading the
archive.

## Sources

| Source | Key | Through | Volume |
|---|---|---|---|
| r/LocalLLaMA | `localllama` | [Arctic Shift](https://arctic-shift.photon-reddit.com), a minute or two behind | ~100 posts, ~2.5k comments a day |
| Hacker News | `hn` | [Algolia's HN search API](https://hn.algolia.com/api) | ~800 stories, ~8–12k comments a day |

**r/LocalLLaMA**: Reddit refuses this machine — the site, `reddit.com/...json`, `api.reddit.com`, RSS
and every mirror tried answer 403 or a bot challenge. Arctic Shift serves the same records with a query
API. PullPush was the other candidate, but its archive stopped in October.

**Hacker News**: everything, not only AI: every story (Ask HN, Show HN and polls included; job ads
aren't) and every comment. Algolia returns at most 1000 hits per query, newest first, so a range is read
in time windows (6 h of stories, 1 h of comments) and a window holding more is halved until it fits.

## What a run does

For each source, one after the other (a source that fails is reported; the others still run):

1. **Posts**: from `min(watermark − 1 h, now − refresh)` to now, oldest first. A first run starts
   `--days` back instead.
2. **Comments**: the same range, flat (each row keeps `post_id` and `parent_id`, enough to rebuild a
   thread).
3. **Missing threads**: a comment can point at a post older than the window; those posts are fetched
   by id so no comment is orphaned. Some never turn up: HN's search drops dead (flagged) stories but
   keeps their comments (~100 a week). Only the comments read in this run are checked, so those are
   asked about once or twice and then left as orphans, harmless to the digest.

Everything is an upsert keyed by `(source, id)`. The last `--refresh-hours` (default 36) is read again
on every run: Arctic Shift archives a post or comment at score 1 and fills in the real score over about
36 hours, and HN points keep moving for about a day. Pass `--refresh-hours 0` to only add new items.

The high-water marks live in the `meta` table and move after each committed page, so an interrupted
backfill resumes where it stopped. A failed or rate-limited request is retried with backoff (honouring
`X-RateLimit-Reset`), not dropped.

## Options

| Flag | Default | Meaning |
|---|---|---|
| `--source NAME` | all | only this source (repeatable): `localllama`, `hn` |
| `--days N` | `7` | first run of a source: how far back to backfill |
| `--refresh-hours N` | `36` | every run: re-read this much recent history for scores (`0` disables) |
| `--db PATH` | `data/digest.db` | where the archive lives |
| `--quiet` | off | only the final report |

`data/` is gitignored.

## What is stored

```sql
posts(source, id, created_utc, author, title, text, url, flair, score, num_comments, fetched_utc)
comments(source, id, post_id, parent_id, author, body, created_utc, score, fetched_utc)
meta(key, value)   -- <source>:posts_through, <source>:comments_through
```

- `source` is `localllama` or `hn`; ids are the site's own (Reddit base-36 without `t3_`/`t1_`, HN
  numbers), unique per source.
- `parent_id` is the comment being answered, or null for a top-level comment.
- `text` and `body` are Markdown-ish plain text: Reddit's own Markdown, HN's HTML converted (paragraphs,
  links, `*emphasis*`, code blocks).
- `flair` is the Reddit flair, or `Ask HN` / `Show HN` / `Launch HN` / `Poll`.
- `score` on comments is null for HN, which doesn't publish comment scores.
- Timestamps are epoch seconds, UTC.
- Links: `https://www.reddit.com/r/LocalLLaMA/comments/<id>/` and
  `https://news.ycombinator.com/item?id=<id>` (posts and comments alike).

An archive from locallamatop (schema version 1, Reddit only) is migrated in place when opened: its rows
become `localllama`, the prefixes go, the watermarks get the source's name.
