// The sync's two promises: the first run reaches back `days`, and a later run starts from the
// watermark or the score-refresh window, whichever is older.

import { expect, test } from "vite-plus/test";
import type { Comment, Post, Range, Source } from "../src/arctic.ts";
import { getMeta, openDb, totals } from "../src/db.ts";
import { sync } from "../src/sync.ts";

function post(id: string, created: number): Post {
  return {
    id,
    created_utc: created,
    author: "someone",
    title: id,
    selftext: "",
    url: null,
    link_flair_text: null,
    score: 1,
    num_comments: 0,
  };
}

function comment(id: string, link: string, created: number): Comment {
  return { id, link_id: link, parent_id: link, author: "someone", body: id, created_utc: created, score: 1 };
}

class FakeSource implements Source {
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

  postsByIds(): Promise<Post[]> {
    return Promise.resolve(this.#byId);
  }
}

test("first run: reaches back the requested days and records the watermarks", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([[post("p1", now - 1000)]], [[comment("c1", "t3_p1", now - 900)]]);
  const db = openDb(":memory:");

  const report = await sync({ db, source, now, days: 7 });

  expect(source.ranges[0]).toEqual({ after: now - 7 * 86_400, before: now });
  expect(source.ranges[1]).toEqual({ after: now - 7 * 86_400, before: now });
  expect(report.postsNew).toBe(1);
  expect(report.commentsNew).toBe(1);
  expect(getMeta(db, "posts_through")).toBe(String(now - 1000));
  expect(getMeta(db, "comments_through")).toBe(String(now - 900));
});

test("later run: starts at the refresh window when the watermark is recent", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([[post("p1", now - 1000)]], [[comment("c1", "t3_p1", now - 900)]]);
  const db = openDb(":memory:");
  await sync({ db, source, now, days: 7 });

  source.ranges.length = 0;
  await sync({ db, source, now: now + 3600, days: 7 });

  expect(source.ranges[0]!.after).toBe(now + 3600 - 36 * 3600);
});

test("later run: starts at the watermark when the last run is older than the refresh window", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([[post("p1", now - 1000)]], [[comment("c1", "t3_p1", now - 900)]]);
  const db = openDb(":memory:");
  await sync({ db, source, now, days: 7 });

  source.ranges.length = 0;
  const weekLater = now + 7 * 86_400;
  await sync({ db, source, now: weekLater, days: 7 });

  expect(source.ranges[0]!.after).toBe(now - 1000 - 3600);
});

test("comments on an older thread pull that post in", async () => {
  const now = 1_000_000_000;
  const source = new FakeSource([], [[comment("c1", "t3_old", now - 50)]], [post("old", now - 900_000)]);
  const db = openDb(":memory:");

  const report = await sync({ db, source, now, days: 7 });

  expect(report.postsFilled).toBe(1);
  expect(totals(db).posts).toBe(1);
  expect(totals(db).comments).toBe(1);
});
