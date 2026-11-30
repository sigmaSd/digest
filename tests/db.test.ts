// Storage: upserts keep one row per Reddit id and refresh scores; the meta watermarks drive the sync.

import { expect, test } from "vite-plus/test";
import type { Comment, Post } from "../src/arctic.ts";
import { getMeta, missingPostIds, openDb, setMeta, totals, upsertComments, upsertPosts } from "../src/db.ts";

function post(overrides: Partial<Post> = {}): Post {
  return {
    id: "p1",
    created_utc: 100,
    author: "someone",
    title: "a post",
    selftext: "",
    url: null,
    link_flair_text: "Discussion",
    score: 1,
    num_comments: 0,
    ...overrides,
  };
}

function comment(overrides: Partial<Comment> = {}): Comment {
  return {
    id: "c1",
    link_id: "t3_p1",
    parent_id: "t3_p1",
    author: "someone",
    body: "a comment",
    created_utc: 110,
    score: 1,
    ...overrides,
  };
}

test("posts: reading the same post again updates it instead of duplicating it", () => {
  const db = openDb(":memory:");
  expect(upsertPosts(db, [post()], 1000)).toBe(1);
  expect(upsertPosts(db, [post({ score: 42, num_comments: 7 })], 2000)).toBe(0);
  expect(totals(db).posts).toBe(1);
});

test("comments: a comment on an unknown thread is reported, then resolved", () => {
  const db = openDb(":memory:");
  upsertComments(db, [comment()], 1000);
  expect(missingPostIds(db)).toEqual(["p1"]);

  upsertPosts(db, [post()], 1000);
  expect(missingPostIds(db)).toEqual([]);
  expect(totals(db).comments).toBe(1);
});

test("meta: values are set and overwritten", () => {
  const db = openDb(":memory:");
  expect(getMeta(db, "posts_through")).toBeNull();
  setMeta(db, "posts_through", "100");
  setMeta(db, "posts_through", "200");
  expect(getMeta(db, "posts_through")).toBe("200");
});
