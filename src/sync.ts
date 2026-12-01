// One sync of one source: read what is new since its watermarks, plus the last `refreshHours` again so
// scores settle (Arctic Shift archives at score 1 and fills in the real score over ~36 h; HN points keep
// moving for about a day), then fetch any post a comment points at that the window missed.

import type { Source } from "./source.ts";
import { getMeta, missingPostIds, setMeta, upsertComments, upsertPosts, type Db } from "./db.ts";

/** Re-read a little before the watermark, so items landing at the seam are not missed. */
const OVERLAP = 3600;
const DEFAULT_DAYS = 7;
const DEFAULT_REFRESH_HOURS = 36;

export type SyncOptions = {
  db: Db;
  source: Source;
  /** First run: how far back to go. */
  days?: number;
  /** Every run: re-read this much recent history for score updates (0 disables). */
  refreshHours?: number;
  now?: number;
  log?: (line: string) => void;
  /** Each page read, for a progress bar (`pnpm serve`'s Sync). */
  progress?: (step: SyncStep) => void;
};

/** Where a sync is: reading posts or comments from `since` to `until`, up to `through` so far. */
export type SyncStep = {
  source: string;
  kind: "posts" | "comments";
  since: number;
  until: number;
  through: number;
  read: number;
  fresh: number;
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
  const log = options.log ?? (() => {});
  const started = Date.now();

  const postFrom = startFrom(getMeta(db, `${source.name}:posts_through`), now - days * 86400, now - refresh);
  const commentFrom = startFrom(
    getMeta(db, `${source.name}:comments_through`),
    now - days * 86400,
    now - refresh,
  );

  let postsSeen = 0;
  let postsNew = 0;
  let pages = 0;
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

  return {
    postsNew,
    postsSeen,
    commentsNew,
    commentsSeen,
    postsFilled,
    seconds: (Date.now() - started) / 1000,
  };
}

/** First run: `fallback` back. Later: from the watermark (minus the overlap), or the refresh window. */
function startFrom(mark: string | null, fallback: number, refreshStart: number): number {
  const watermark = Number(mark ?? 0);
  return watermark > 0 ? Math.min(watermark - OVERLAP, refreshStart) : fallback;
}

function bump(db: Db, key: string, value: number): void {
  if (value > Number(getMeta(db, key) ?? 0)) setMeta(db, key, String(value));
}
