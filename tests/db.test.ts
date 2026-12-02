// Storage: upserts keep one row per (source, id) and refresh scores; the meta watermarks drive the sync;
// a locallamatop archive (schema 1) is migrated in place.

import { expect, test } from "vite-plus/test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { getMeta, missingPostIds, openDb, setMeta, totals, upsertComments, upsertPosts } from "../src/db.ts";
import type { Comment, Post } from "../src/source.ts";

function post(overrides: Partial<Post> = {}): Post {
  return {
    id: "p1",
    created_utc: 100,
    author: "someone",
    title: "a post",
    text: "",
    url: null,
    flair: "Discussion",
    score: 1,
    num_comments: 0,
    ...overrides,
  };
}

function comment(overrides: Partial<Comment> = {}): Comment {
  return {
    id: "c1",
    post_id: "p1",
    parent_id: null,
    author: "someone",
    body: "a comment",
    created_utc: 110,
    score: 1,
    ...overrides,
  };
}

test("posts: reading the same post again updates it instead of duplicating it", () => {
  const db = openDb(":memory:");
  expect(upsertPosts(db, "hn", [post()], 1000)).toBe(1);
  expect(upsertPosts(db, "hn", [post({ score: 42, num_comments: 7 })], 2000)).toBe(0);
  expect(totals(db).posts).toBe(1);
});

test("comments: a comment on an unknown thread is reported, then resolved", () => {
  const db = openDb(":memory:");
  upsertComments(db, "hn", [comment()], 1000);
  expect(missingPostIds(db, "hn")).toEqual(["p1"]);

  upsertPosts(db, "hn", [post()], 1000);
  expect(missingPostIds(db, "hn")).toEqual([]);
  expect(totals(db).comments).toBe(1);
});

test("meta: values are set and overwritten", () => {
  const db = openDb(":memory:");
  expect(getMeta(db, "posts_through")).toBeNull();
  setMeta(db, "posts_through", "100");
  setMeta(db, "posts_through", "200");
  expect(getMeta(db, "posts_through")).toBe("200");
});

test("sources: the same id from two sources is two rows, and each source sees only its own", () => {
  const db = openDb(":memory:");
  upsertPosts(db, "hn", [post()], 1000);
  upsertPosts(db, "localllama", [post()], 1000);
  upsertComments(db, "localllama", [comment({ post_id: "elsewhere" })], 1000);

  expect(totals(db).posts).toBe(2);
  expect(totals(db, "hn")).toEqual({ posts: 1, comments: 0 });
  expect(missingPostIds(db, "hn")).toEqual([]);
  expect(missingPostIds(db, "localllama")).toEqual(["elsewhere"]);
});

test("comments: a missing score is stored as null, not 0", () => {
  const db = openDb(":memory:");
  upsertComments(db, "hn", [comment({ score: null })], 1000);
  expect(db.prepare("SELECT score FROM comments").get()).toEqual({ score: null });
});

test("migration: a locallamatop archive becomes r/LocalLLaMA rows without Reddit's prefixes", () => {
  // A real file (the migration runs on open), in the test cache rather than anywhere real.
  const dir = fileURLToPath(
    new URL(`../node_modules/.cache/digest-tests/db-${process.env.VITEST_POOL_ID ?? 0}/`, import.meta.url),
  );
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "old.db");
  try {
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE posts (id TEXT PRIMARY KEY, created_utc INTEGER NOT NULL, author TEXT, title TEXT NOT NULL,
        selftext TEXT, url TEXT, flair TEXT, score INTEGER NOT NULL DEFAULT 0,
        num_comments INTEGER NOT NULL DEFAULT 0, fetched_utc INTEGER NOT NULL) STRICT;
      CREATE TABLE comments (id TEXT PRIMARY KEY, link_id TEXT NOT NULL, parent_id TEXT, author TEXT,
        body TEXT NOT NULL, created_utc INTEGER NOT NULL, score INTEGER NOT NULL DEFAULT 0,
        fetched_utc INTEGER NOT NULL) STRICT;
      CREATE INDEX comments_link ON comments(link_id);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
      INSERT INTO posts VALUES ('p1', 100, 'a', 'title', 'body', 'u', 'News', 5, 2, 1);
      INSERT INTO comments VALUES ('c1', 't3_p1', 't3_p1', 'a', 'top', 110, 3, 1);
      INSERT INTO comments VALUES ('c2', 't3_p1', 't1_c1', 'b', 'reply', 120, 1, 1);
      INSERT INTO meta VALUES ('posts_through', '100'), ('comments_through', '120');
    `);
    old.close();

    const db = openDb(file);
    expect(db.prepare("SELECT source, id, text, flair FROM posts").all()).toEqual([
      { source: "localllama", id: "p1", text: "body", flair: "News" },
    ]);
    expect(db.prepare("SELECT id, post_id, parent_id FROM comments ORDER BY id").all()).toEqual([
      { id: "c1", post_id: "p1", parent_id: null },
      { id: "c2", post_id: "p1", parent_id: "c1" },
    ]);
    expect(getMeta(db, "localllama:posts_through")).toBe("100");
    expect(getMeta(db, "localllama:comments_through")).toBe("120");
    expect(getMeta(db, "posts_through")).toBeNull();
    db.close();

    // Opening it again changes nothing. (Closed before the folder goes: Windows can't delete an open file.)
    const again = openDb(file);
    expect(totals(again)).toEqual({ posts: 1, comments: 2 });
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
