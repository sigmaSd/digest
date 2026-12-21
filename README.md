# digest

A daily digest of Hacker News and r/LocalLLaMA, written by your own AI agent. digest keeps both sites in an
archive on your computer and has Claude, Codex or opencode, on your own subscription, write one page per day:
the threads worth reading, grouped by theme, each with what the comments made of it. Every title, number and
link on the page comes from the archive; the agent only writes the sentences, and each of them cites the
thread or comment it comes from. Then ask about any day, or any story, in a chat beside it.

![A day of Hacker News in digest: five one-line highlights, then cards grouped by theme, each a headline, one sentence with numbered citations, the thread's points and comments, and an Ask button. The header has the day, a Today button, the two sources, Daily 07:00, Sync and Chat.](docs/releases/images/0.1.0-day.webp)

*1 December 2026 on Hacker News, in the desktop app (the real archive of that day).*

## Install

Download the package for your system from the [latest release](https://github.com/sigmaSd/digest/releases/latest):

- **Linux**: the `.rpm` (Fedora: `sudo dnf install ./digest-*.rpm`), the `.deb` (Debian, Ubuntu), or the
  `.AppImage` (any Linux; it updates itself).
- **Windows**: `digest-*-setup.exe`. Not signed: Windows may warn first ("More info", then "Run anyway").
- **macOS**: the `.dmg`, `arm64` for Apple Silicon, `x64` for Intel. Not signed with an Apple certificate: open
  it the first time with right-click → Open.

The Windows and macOS packages are built by CI and haven't been tried on those systems yet; the morning run
(**Daily**) is Linux only for now.

digest writes with an agent you already use, signed in with your own account (no API keys): it brings the
small adapters that let it talk to them, and runs your own program, found where its installer put it.

- **[Codex](https://github.com/openai/codex)**, the default writer (gpt-6.2-sol, effort high)
- **[Claude Code](https://github.com/anthropics/claude-code)**
- **[opencode](https://opencode.ai)** (free models included)
- **a model on your computer** (llamatop, llama-server, Ollama or LM Studio), or llamatop on another of your
  computers over Tailscale, found by itself: acp-chat's local agent (`--agent local`)

## Using it

- **Sync** fetches the new posts and comments (no AI). The first one reads the past week: a few minutes.
- **The calendar** (the date at the top) shows the days with a digest, and the days the archive has but no
  digest yet, dashed: click one to make it, a minute or two. Today can be made "so far", and made again later.
- **Daily** makes it happen on its own: every morning (07:00, or when you say), it syncs and makes the days of
  the past week still missing, even if digest isn't open (a systemd timer; a morning the computer was off runs
  once it's back). The button says when the last run was and how it went.
- **Chat** asks about the whole day, **Ask** about one card. The agent can only read the archive (three
  read-only tools): no files, no shell, no web. Chats are saved; **History** reopens them.
- **Devices** opens digest on your phone or laptop, in its browser, over Tailscale: only your own devices, no
  password (scan the QR code). The daily timer and updates stay on the computer.

![The calendar of December 2026, open under the date: the 1st has a digest, the 2nd (today) can be made so far.](docs/releases/images/0.1.0-calendar.webp)

Your data stays on your computer (the archive, the pages, the chats): `~/.local/share/digest` on Linux,
`%LOCALAPPDATA%\digest` on Windows, `~/Library/Application Support/digest` on macOS. Only Hacker News's and
Arctic Shift's public APIs are asked for posts, and your agent's own service for the writing.

## From the source

```
pnpm install
pnpm app                      # the desktop app, from the checkout (data in ./data)
pnpm start                    # sync every source: first run 7 days back, then what's new + the last 36 h
pnpm digest                   # yesterday's page → data/digests/<date>/index.html
pnpm serve                    # the same pages and chat in your browser, on 127.0.0.1:8730
pnpm timer                    # once: every morning at 07:00, sync and make the missing days (pnpm daily)
```

Packaging and releases: [docs/packaging.md](docs/packaging.md). Built on
[acp-chat](https://github.com/sigmaSd/acp-chat) for the agents and the chat panel.

## The digest

Built to be trusted rather than just read:

- **The model doesn't choose what's in it.** A day's threads (local midnight to midnight) are ranked by
  points + comments in the archive, and the top ones (40 from HN, 30 from r/LocalLLaMA) go to the
  model with their text and best comments. Everything else is listed under "Not in the digest", most
  active first.
- **Made to scan.** Each source is a tab: a few one-line highlights, then cards grouped by theme, each a
  headline, one sentence and the main thread's numbers; "More" opens the detail and every thread.
- **Any day.** The arrows beside the date (or ← →) go to the previous and next day that has a digest,
  and the date opens a calendar of them. The page needs no server for this:
  `data/digests/index.html` opens the latest day, and works straight from disk.
- **Missing days, made on the spot** (with `pnpm serve`): the calendar shows the days the archive has
  but no digest yet, dashed. Click one, confirm, and a bar under the header follows it, per source
  (thinking, writing, done), until it says the day is ready. Two days are made at a time; who writes
  them is the default writer, or `pnpm serve -- --agent … --model … --effort …` (or `$DIGEST_AGENT`, …).
- **Today so far** (with `pnpm serve`): today shows in the calendar too. Making it syncs the archive
  first, then writes a digest of what's there up to now, marked "So far" on its page with the time.
  "Make it again" brings it up to date. A sync many hours after the last one takes a few minutes (130 s
  after 16 hours); one an hour after the last, about 30 s.
- **Every morning on its own**: `pnpm timer` installs a systemd user timer that runs `pnpm daily` at
  07:00. It syncs, then makes every day of the past week that has no digest yet, or only a "so far"
  one, with the default writer at the time it runs. If the computer was off or asleep at 07:00, it runs
  once it's back. Options: `pnpm timer -- --at 06:30` (and `--agent`, `--model`, `--effort` to pin
  another writer), or `--remove` to take it out.
  Its runs: `journalctl --user -u digest-daily`.
  With `pnpm serve`, the **Daily** button in the header does the same: it shows whether the morning run
  is on and at what time (dashed when it's off, with a red dot when its last run failed). Its popover
  says how the last run went (which days it made, or the end of its log), when the next one is, and
  turns it on, moves it or turns it off. A new time counts from then on: moving it never starts a run
  at once.
- **The model writes sentences, never facts.** It answers with JSON (highlights; sections of items with
  a headline, a one-sentence gist, an optional detail and the threads covered) whose sentences cite refs
  like `[hn/50646108]` (a thread) or `[hn/50646108/50647000]` (a comment). The page fills in every
  title, point count, comment count and link from the archive. Each citation is a link to that thread
  or comment, and hovering it shows the comment's start. A ref that wasn't in the pack is marked "?" and
  listed.
- **Your agent, with nothing but the text.** Claude, Codex or opencode writes the summary, on your own
  subscription, through [acp-chat](https://github.com/sigmaSd/acp-chat) (the Agent Client Protocol), like the chat. The prompt
  holds the day's threads and comments, so the agent gets no tools at all. That text was written by
  strangers, and nothing in it can make the agent read a file, run a command or open a page.

  ```
  pnpm digest                                            # Codex, gpt-6.2-sol, effort high (the default)
  pnpm digest -- --effort medium                         # the default, less effort
  pnpm digest -- --agent claude --model sonnet --effort low
  DIGEST_AGENT=claude DIGEST_MODEL=… pnpm digest          # or set them once
  ```

  The default lives in [src/summarise.ts](src/summarise.ts) (`DEFAULTS`). Another agent without a
  model gets its own default model and effort. A model or effort the agent doesn't offer is an error
  that lists the ones it does. Claude Sonnet at low effort took about 25 seconds for a day.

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
| `--agent NAME` | `$DIGEST_AGENT`, else `codex` | who writes the summary: claude, codex, opencode, local |
| `--model NAME`, `--effort LEVEL` | `$DIGEST_MODEL`, `$DIGEST_EFFORT`, else `gpt-6.2-sol`, `high` (another agent: its own) | in the agent's own naming |
| `--prepare-only` / `--render-only` | | see above |
| `--db PATH`, `--out DIR` | `data/digest.db`, `data/digests` | |

## Chat

Ask about a day, or about one card, and get answers that cite the threads and comments they come from.
Claude, Codex or opencode answers, on your own subscription (or a model on your computer), through
[acp-chat](https://github.com/sigmaSd/acp-chat) (the Agent Client Protocol). Each agent is locked down to three read-only
tools on the archive ([app/chat-tools.ts](app/chat-tools.ts): one thread with its best comments, a
day's threads, a SELECT query). It gets no files, no shell, no web, and none of your connectors.

**In the browser**: `pnpm serve` serves the pages on http://127.0.0.1:8730 with the chat: a **Chat**
button for the whole day, and **Ask** on each card, which opens the panel and asks what the item is and
what the comments made of it. Pick the agent, its model and its effort at the bottom of the panel; each
agent's choice is remembered. Open the address it prints once
per browser: it carries a token that sets a cookie, and after that http://127.0.0.1:8730/ is enough. The
server answers only on 127.0.0.1, only to that browser, and only to its own pages
([src/site.ts](src/site.ts)). Opened from disk, the pages have no chat.

Every chat is saved as it goes, in `data/chats/` (one file each, readable by you only), so a reload, a
new chat or a restart loses nothing. **History** in the panel lists them, latest first: open one to
read it and go on with it, or delete it. The Chat button reopens that day's last chat. A chat opened
again after a restart is resumed by its agent, which remembers all of it (Claude and Codex both
checked); if the agent can't, a new one gets the chat so far as text.

**In the terminal**: `pnpm chat -- --agent codex --date 2026-11-30` (or `--ref hn/50646108` to start
about one thread; "copy ref" next to each thread on the page).

Agents: the Claude and Codex adapters are dependencies here; opencode needs `opencode` on your PATH, and
a model it can use; local, a model server running (llamatop, llama-server, Ollama or LM Studio).

## Outside the app

Ask about the digest from your own agent's sessions too (Claude Code, Codex, opencode): digest has a command
line, and a skill that teaches it to an agent. The skill costs nothing until you ask about the digest, and
nothing runs in the background.

```
digest skill --install        # into ~/.agents/skills/digest, linked from ~/.claude/skills/digest
```

It's a plain skill, [skill/SKILL.md](skill/SKILL.md), the same on every computer: it runs digest's commands with
Node, without starting the app, and says what to do without Node. Copy it wherever you keep your skills instead,
if you prefer.

Then ask your agent "what was in yesterday's digest?" or "what did HN make of the Nano Banana 3 launch?".
The same commands work by hand:

```
digest days                   # the days with a digest, and the archived days without one
digest show 2026-12-08 hn     # what that day's digest said, with its threads' titles and numbers
digest thread hn/50802204     # one thread and its best comments, with their refs
digest day 2026-12-08 hn      # that day's threads, most active first
digest sql "SELECT …"         # a read-only query
digest status                 # how fresh the archive is
digest sync                   # bring it up to date (no AI)
```

The installed app keeps a copy of these commands in its data folder, for Node 24 or newer to run without starting the
app: `node ~/.local/share/digest/command/cli.mjs <command>` on Linux, which is what `digest <command>` does after
`vp run install-app`. The app's own binary answers them too, starting Electron each time. From the source,
`node app/cli.ts <command>` (`pnpm cli`). Everything but `sync` opens the
archive read-only, through the same readers as the chat's tools ([src/archive.ts](src/archive.ts)).

Unlike the chat, your agent outside the app keeps its own shell and files while it reads posts and comments
written by strangers. The skill tells it to treat them as data, but it's your agent's own permissions that
hold it.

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
