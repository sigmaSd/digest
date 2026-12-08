// The sync's promises: the first run reaches back `days`, and a later run starts from the watermark or
// the score-refresh window, whichever is older, the window only when its last whole read is 6 h old.

import { expect, test } from "vite-plus/test";
import type { Comment, Post, Range, Source } from "../src/source.ts";
import { getMeta, openDb, totals } from "../src/db.ts";
import { sync, type SyncStep } from "../src/sync.ts";
import { syncDetail } from "../src/run-sync.ts";

function post(id: string, created: number): Post {
  return {
    id,
    created_utc: created,
    author: "someone",
    title: id,
    text: "",
    url: null,
    flair: null,
    score: 1,
    num_comments: 0,
  };
}

function comment(id: string, post: string, created: number): Comment {
  return { id, post_id: post, parent_id: null, author: "someone", body: id, created_utc: created, score: 1 };
}

class FakeSource implements Source {
  readonly name = "fake";
  readonly label = "Fake";
  ranges: Range[] = [];
  postPages: Post[][];
  commentPages: Comment[][];
  #byId: Post[];

  constructor(posts: Post[][], comments: Comment[][], byId: Post[] = []) {
    this.postPages = posts;
    this.commentPages = comments;
    this.#byId = byId;
  }

  async *posts(range: Range): AsyncGenerator<Post[]> {
    this.ranges.push({ ...range });
    yield* this.postPages;
  }

  async *comments(range: Range): AsyncGenerator<Comment[]> {
    this.ranges.push({ ...range });
    yield* this.commentPages;
  }

  postsByIds(_ids: string[]): Promise<Post[]> {
    return Promise.resolve(this.#byId);
  }
}

test("first run: reaches back the requested days and records the watermarks", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([[post("p1", now - 1000)]], [[comment("c1", "p1", now - 900)]]);
  const db = openDb(":memory:");

  const report = await sync({ db, source, now, days: 7 });

  expect(source.ranges[0]).toEqual({ after: now - 7 * 86_400, before: now });
  expect(source.ranges[1]).toEqual({ after: now - 7 * 86_400, before: now });
  expect(report.postsNew).toBe(1);
  expect(report.commentsNew).toBe(1);
  expect(getMeta(db, "fake:posts_through")).toBe(String(now - 1000));
  expect(getMeta(db, "fake:comments_through")).toBe(String(now - 900));
});

test("later run: starts at the refresh window when the watermark is recent", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([[post("p1", now - 1000)]], [[comment("c1", "p1", now - 900)]]);
  const db = openDb(":memory:");
  await sync({ db, source, now, days: 7 });

  source.ranges.length = 0;
  const later = now + 7 * 3600;
  await sync({ db, source, now: later, days: 7 });

  expect(source.ranges[0]!.after).toBe(later - 36 * 3600);
  expect(source.ranges[1]!.after).toBe(later - 36 * 3600);
  expect(getMeta(db, "fake:refreshed_at")).toBe(String(later));
});

test("later run: within 6 h of the last refresh, starts at the watermarks", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([[post("p1", now - 1000)]], [[comment("c1", "p1", now - 900)]]);
  const db = openDb(":memory:");
  await sync({ db, source, now, days: 7 });

  source.ranges.length = 0;
  await sync({ db, source, now: now + 3600, days: 7 });

  expect(source.ranges[0]!.after).toBe(now - 1000 - 3600);
  expect(source.ranges[1]!.after).toBe(now - 900 - 3600);
  // not a whole refresh: the next one is still due 6 h after the first run
  expect(getMeta(db, "fake:refreshed_at")).toBe(String(now));
});

test("later run: starts at the watermark when the last run is older than the refresh window", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([[post("p1", now - 1000)]], [[comment("c1", "p1", now - 900)]]);
  const db = openDb(":memory:");
  await sync({ db, source, now, days: 7 });

  source.ranges.length = 0;
  const weekLater = now + 7 * 86_400;
  await sync({ db, source, now: weekLater, days: 7 });

  expect(source.ranges[0]!.after).toBe(now - 1000 - 3600);
});

test("comments on an older thread pull that post in", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([], [[comment("c1", "old", now - 50)]], [post("old", now - 900_000)]);
  const db = openDb(":memory:");

  const report = await sync({ db, source, now, days: 7 });

  expect(report.postsFilled).toBe(1);
  expect(totals(db).posts).toBe(1);
  expect(totals(db).comments).toBe(1);
});

test("a post that never turns up stops being asked for once its comments are behind the window", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([], [[comment("c1", "dead", now - 50)]]);
  const asked: string[][] = [];
  source.postsByIds = (ids: string[]) => {
    asked.push(ids);
    return Promise.resolve([]);
  };
  const db = openDb(":memory:");
  await sync({ db, source, now, days: 7 });

  // The next run re-reads the hour before the watermark, c1 included; the one after has moved past it.
  const later = now + 3 * 86_400;
  source.commentPages = [[comment("c2", "alive", later - 50)]];
  await sync({ db, source, now: later, days: 7 });
  source.commentPages = [];
  await sync({ db, source, now: later + 3 * 86_400, days: 7 });

  expect(asked.map((ids) => ids.includes("dead"))).toEqual([true, true, false]);
});

test("progress: a step at the start of posts and of comments, then one a page", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([[post("p1", now - 1000)]], [[comment("c1", "p1", now - 900)]]);
  const steps: SyncStep[] = [];

  await sync({ db: openDb(":memory:"), source, now, days: 7, progress: (step) => steps.push(step) });

  expect(steps.map(({ kind, through, read }) => ({ kind, through, read }))).toEqual([
    { kind: "posts", through: now - 7 * 86_400, read: 0 },
    { kind: "posts", through: now - 1000, read: 1 },
    { kind: "comments", through: now - 7 * 86_400, read: 0 },
    { kind: "comments", through: now - 900, read: 1 },
  ]);
});

test("progress: a retry reads as the server being busy, at the same place in the bar", () => {
  const step = {
    source: "r/LocalLLaMA",
    kind: "comments" as const,
    since: 0,
    until: 100,
    through: 50,
    read: 300,
    fresh: 12,
    phase: 1,
    phases: 4,
  };
  const waiting = syncDetail({ ...step, retry: { attempt: 2, tries: 6, seconds: 4, reason: "Timeout" } });

  expect(waiting.detail).toMatch(/^r\/LocalLLaMA comments, up to .* · server busy, retry 2\/6 in 4s$/);
  expect(waiting.share).toBe(syncDetail(step).share);
});
