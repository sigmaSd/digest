# digest

A daily digest of Hacker News and r/LocalLLaMA, one HTML page per day, written by whichever model you
like from a local SQLite archive of both.

```
pnpm start                    # sync every source: first run 7 days back, then what's new + the last 36 h
pnpm digest                   # yesterday's page → data/digests/<date>/index.html
```

## The digest

Built to be trusted rather than just read:

- **The model doesn't choose what's in it.** A day's threads (local midnight to midnight) are ranked by
  points + comments in the archive, and the top ones (40 from HN, 30 from r/LocalLLaMA) go to the
  model with their text and best comments. Everything else is listed under "Not in the digest", most
  active first.
- **Made to scan.** Each source is a tab: a few one-line highlights, then cards grouped by theme, each a
  headline, one sentence and the main thread's numbers; "More" opens the detail and every thread.
- **The model writes sentences, never facts.** It answers with JSON (highlights; sections of items with
  a headline, a one-sentence gist, an optional detail and the threads covered) whose sentences cite refs
  like `[hn/50646108]` (a thread) or `[hn/50646108/50647000]` (a comment). The page fills in every
  title, point count, comment count and link from the archive. Each citation is a link to that thread
  or comment, and hovering it shows the comment's start. A ref that wasn't in the pack is marked "?" and
  listed.
- **Any agent.** The app calls no model API; the summary is a command line that gets the prompt on
  stdin, or as a file where the command says `{file}`:

  ```
  pnpm digest                                            # claude -p (the default)
  pnpm digest -- --agent "claude -p --model sonnet"
  pnpm digest -- --agent 'opencode run -f {file} "Follow the attached instructions."'
  DIGEST_AGENT="…" pnpm digest                           # or set it once
  ```

- **Or no agent at all**: `--prepare-only` writes the prompts; give `<source>.prompt.md` to any model,
  save its JSON answer as `<source>.json` beside it, then `--render-only`. `--render-only` also
  re-renders a day without asking the model again.
- **No profanity on the page**: the prompt asks for none, and common swear words in titles and quoted
  comments are masked ("s***"). The archive keeps the originals.

Each day's folder, `data/digests/<date>/`, keeps what the model was given (`<source>.prompt.md`), its
raw answer (`<source>.answer.txt`), the parsed summary (`<source>.json`) and the page (`index.html`).
The prompt is [prompts/digest.md](prompts/digest.md).

| `pnpm digest -- …` | Default | Meaning |
|---|---|---|
| `--date YYYY-MM-DD` | yesterday | which local day |
| `--source NAME` | all | only this source (repeatable) |
| `--agent "COMMAND"` | `$DIGEST_AGENT`, else `claude -p` | what writes the summary |
| `--prepare-only` / `--render-only` | | see above |
| `--db PATH`, `--out DIR` | `data/digest.db`, `data/digests` | |

To ask about an item, copy its ref ("copy ref" next to each thread) and ask an agent opened in this
folder; the archive is plain SQLite, described below.

## The archive

```
pnpm start                    # every source: first run 7 days back, then the last 36 h again
pnpm start -- --source hn     # one source (localllama, hn)
pnpm start -- --days 30       # a longer first backfill
```

### Sources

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

### What a run does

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

### Options

| Flag | Default | Meaning |
|---|---|---|
| `--source NAME` | all | only this source (repeatable): `localllama`, `hn` |
| `--days N` | `7` | first run of a source: how far back to backfill |
| `--refresh-hours N` | `36` | every run: re-read this much recent history for scores (`0` disables) |
| `--db PATH` | `data/digest.db` | where the archive lives |
| `--quiet` | off | only the final report |

`data/` is gitignored.

### What is stored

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
