// One sync of one source: read what is new since its watermarks, plus the last `refreshHours` again so
// scores settle (Arctic Shift archives at score 1 and fills in the real score over ~36 h; HN points keep
// moving for about a day), then fetch any post a comment points at that the window missed. The refresh
// is most of a run's pages, and scores hardly move in an hour: a run within `refreshEveryHours` of the
// last whole refresh reads only what is new.

import type { Retry } from "./http.ts";
import type { Source } from "./source.ts";
import { getMeta, missingPostIds, setMeta, upsertComments, upsertPosts, type Db } from "./db.ts";

/** Re-read a little before the watermark, so items landing at the seam are not missed. */
const OVERLAP = 3600;
const DEFAULT_DAYS = 7;
const DEFAULT_REFRESH_HOURS = 36;
const DEFAULT_REFRESH_EVERY_HOURS = 6;

export type SyncOptions = {
  db: Db;
  source: Source;
  /** First run: how far back to go. */
  days?: number;
  /** Every run: re-read this much recent history for score updates (0 disables). */
  refreshHours?: number;
  /** Re-read that history at most this often (0: every run); runs in between start at the watermarks. */
  refreshEveryHours?: number;
  now?: number;
  log?: (line: string) => void;
  /** The start of posts and of comments, then each page read, for a progress bar (`pnpm serve`'s Sync). */
  progress?: (step: SyncStep) => void;
};

/**
 * Where a sync is: reading posts or comments from `since` to `until`, up to `through` so far; with `retry`,
 * waiting on a server that turned the next page away (the sync command adds it, app/sync.ts).
 */
export type SyncStep = {
  source: string;
  kind: "posts" | "comments";
  since: number;
  until: number;
  through: number;
  read: number;
  fresh: number;
  retry?: Retry;
};

export type Report = {
  postsNew: number;
  postsSeen: number;
  commentsNew: number;
  commentsSeen: number;
  postsFilled: number;
  seconds: number;
};

export async function sync(options: SyncOptions): Promise<Report> {
  const { db, source } = options;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const days = Math.max(1, options.days ?? DEFAULT_DAYS);
  const refresh = Math.max(0, options.refreshHours ?? DEFAULT_REFRESH_HOURS) * 3600;
  const refreshEvery = Math.max(0, options.refreshEveryHours ?? DEFAULT_REFRESH_EVERY_HOURS) * 3600;
  const log = options.log ?? (() => {});
  const started = Date.now();

  // the refresh window, if it is due; else nothing before the watermarks
  const refreshedAt = Number(getMeta(db, `${source.name}:refreshed_at`) ?? 0);
  const refreshStart = now - refreshedAt >= refreshEvery ? now - refresh : Infinity;
  const postFrom = startFrom(getMeta(db, `${source.name}:posts_through`), now - days * 86400, refreshStart);
  const commentFrom = startFrom(
    getMeta(db, `${source.name}:comments_through`),
    now - days * 86400,
    refreshStart,
  );

  let postsSeen = 0;
  let postsNew = 0;
  let pages = 0;
  // a step before the first page, so a slow first request shows where the sync is
  options.progress?.({
    source: source.label,
    kind: "posts",
    since: postFrom,
    until: now,
    through: postFrom,
    read: 0,
    fresh: 0,
  });
  for await (const page of source.posts({ after: postFrom, before: now })) {
    if (page.length === 0) continue;
    postsSeen += page.length;
    postsNew += upsertPosts(db, source.name, page, now);
    bump(db, `${source.name}:posts_through`, page[page.length - 1]!.created_utc);
    options.progress?.({
      source: source.label,
      kind: "posts",
      since: postFrom,
      until: now,
      through: page[page.length - 1]!.created_utc,
      read: postsSeen,
      fresh: postsNew,
    });
    if (++pages % 10 === 0) log(`${source.label} posts: ${postsSeen} read, ${postsNew} new`);
  }

  let commentsSeen = 0;
  let commentsNew = 0;
  pages = 0;
  options.progress?.({
    source: source.label,
    kind: "comments",
    since: commentFrom,
    until: now,
    through: commentFrom,
    read: 0,
    fresh: 0,
  });
  for await (const page of source.comments({ after: commentFrom, before: now })) {
    if (page.length === 0) continue;
    commentsSeen += page.length;
    commentsNew += upsertComments(db, source.name, page, now);
    bump(db, `${source.name}:comments_through`, page[page.length - 1]!.created_utc);
    options.progress?.({
      source: source.label,
      kind: "comments",
      since: commentFrom,
      until: now,
      through: page[page.length - 1]!.created_utc,
      read: commentsSeen,
      fresh: commentsNew,
    });
    if (++pages % 10 === 0) log(`${source.label} comments: ${commentsSeen} read, ${commentsNew} new`);
  }

  // A comment on a thread older than the backfill: the post itself would be missing from every report.
  // Only this run's comments: one whose post never turns up (a dead HN story) is asked about once.
  const missing = missingPostIds(db, source.name, commentFrom);
  let postsFilled = 0;
  if (missing.length > 0) {
    log(`${source.label}: comments point at ${missing.length} posts outside the window; fetching them`);
    postsFilled = upsertPosts(db, source.name, await source.postsByIds(missing), now);
  }
  // when this source was last brought up to date (the page shows it)
  setMeta(db, `${source.name}:synced_at`, String(Math.floor(Date.now() / 1000)));
  // and when it last read the whole refresh window (a first run, a long gap, or a refresh that was due)
  if (Math.max(postFrom, commentFrom) <= now - refresh)
    setMeta(db, `${source.name}:refreshed_at`, String(now));

  return {
    postsNew,
    postsSeen,
    commentsNew,
    commentsSeen,
    postsFilled,
    seconds: (Date.now() - started) / 1000,
  };
}

/**
 * First run: `fallback` back. Later: from the watermark (minus the overlap), or the refresh window when
 * one is due (`refreshStart` is Infinity when not).
 */
function startFrom(mark: string | null, fallback: number, refreshStart: number): number {
  const watermark = Number(mark ?? 0);
  return watermark > 0 ? Math.min(watermark - OVERLAP, refreshStart) : fallback;
}

function bump(db: Db, key: string, value: number): void {
  if (value > Number(getMeta(db, key) ?? 0)) setMeta(db, key, String(value));
}
