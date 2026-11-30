// SQLite storage: posts and comments keyed by Reddit id, so every run is an upsert — a thread read
// again (the score-refresh window) updates in place instead of duplicating, and an interrupted
// backfill resumes from its last committed page.
//
// `meta` holds the high-water marks: the newest created_utc written for posts and comments. A run
// starts from min(watermark - 1 h, now - refresh), so nothing is missed at the seam and recent scores
// keep settling.

import { DatabaseSync } from "node:sqlite";
import type { Comment, Post } from "./arctic.ts";

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  created_utc INTEGER NOT NULL,
  author TEXT,
  title TEXT NOT NULL,
  selftext TEXT,
  url TEXT,
  flair TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  num_comments INTEGER NOT NULL DEFAULT 0,
  fetched_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL,
  parent_id TEXT,
  author TEXT,
  body TEXT NOT NULL,
  created_utc INTEGER NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  fetched_utc INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS comments_link ON comments(link_id);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
`;

/** Opens (creating if needed) the archive at `file`, or an in-memory one for tests. */
export function openDb(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec(SCHEMA);
  return db;
}

/** Writes a page of posts; returns how many were new. */
export function upsertPosts(db: Db, posts: Post[], now: number): number {
  if (posts.length === 0) return 0;
  const before = count(db, "posts");
  const insert = db.prepare(`
    INSERT INTO posts (id, created_utc, author, title, selftext, url, flair, score, num_comments, fetched_utc)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      created_utc = excluded.created_utc,
      author = excluded.author,
      title = excluded.title,
      selftext = excluded.selftext,
      url = excluded.url,
      flair = excluded.flair,
      score = excluded.score,
      num_comments = excluded.num_comments,
      fetched_utc = excluded.fetched_utc
  `);
  transaction(db, () => {
    for (const post of posts) {
      insert.run(
        post.id,
        post.created_utc,
        post.author,
        post.title,
        post.selftext,
        post.url,
        post.link_flair_text,
        post.score,
        post.num_comments,
        now,
      );
    }
  });
  return count(db, "posts") - before;
}

/** Writes a page of comments; returns how many were new. */
export function upsertComments(db: Db, comments: Comment[], now: number): number {
  if (comments.length === 0) return 0;
  const before = count(db, "comments");
  const insert = db.prepare(`
    INSERT INTO comments (id, link_id, parent_id, author, body, created_utc, score, fetched_utc)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      link_id = excluded.link_id,
      parent_id = excluded.parent_id,
      author = excluded.author,
      body = excluded.body,
      created_utc = excluded.created_utc,
      score = excluded.score,
      fetched_utc = excluded.fetched_utc
  `);
  transaction(db, () => {
    for (const comment of comments) {
      insert.run(
        comment.id,
        comment.link_id,
        comment.parent_id,
        comment.author,
        comment.body,
        comment.created_utc,
        comment.score,
        now,
      );
    }
  });
  return count(db, "comments") - before;
}

/** Posts a comment points at that are not stored (comments on threads older than the backfill). */
export function missingPostIds(db: Db): string[] {
  const rows = db
    .prepare(`
      SELECT DISTINCT substr(c.link_id, 4) AS id
      FROM comments c
      LEFT JOIN posts p ON p.id = substr(c.link_id, 4)
      WHERE p.id IS NULL AND c.link_id LIKE 't3_%'
    `)
    .all() as { id: string }[];
  return rows.map((row) => row.id);
}

/** How many posts and comments the archive holds. */
export function totals(db: Db): { posts: number; comments: number } {
  return { posts: count(db, "posts"), comments: count(db, "comments") };
}

export function getMeta(db: Db, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    value,
  );
}

function count(db: Db, table: "posts" | "comments"): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
  return row.n;
}

function transaction(db: Db, work: () => void): void {
  db.exec("BEGIN");
  try {
    work();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
