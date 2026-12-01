// SQLite storage: posts and comments keyed by (source, id), so every run is an upsert — a thread read
// again (the score-refresh window) updates in place instead of duplicating, and an interrupted backfill
// resumes from its last committed page.
//
// `meta` holds the high-water marks, per source: `<source>:posts_through` and `<source>:comments_through`,
// the newest created_utc written. A run starts from min(watermark - 1 h, now - refresh), so nothing is
// missed at the seam and recent scores keep settling.
//
// Schema versions (PRAGMA user_version): 1 was locallamatop's Reddit-only archive (no `source`, Reddit's
// `t3_`/`t1_` prefixes kept); 2 adds `source`, strips the prefixes, and makes comment scores nullable for
// Hacker News, which doesn't publish them. Opening a version 1 archive migrates it in place.

import { DatabaseSync } from "node:sqlite";
import type { Comment, Post } from "./source.ts";

export type Db = DatabaseSync;

const VERSION = 2;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS posts (
  source TEXT NOT NULL,
  id TEXT NOT NULL,
  created_utc INTEGER NOT NULL,
  author TEXT,
  title TEXT NOT NULL,
  text TEXT,
  url TEXT,
  flair TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  num_comments INTEGER NOT NULL DEFAULT 0,
  fetched_utc INTEGER NOT NULL,
  PRIMARY KEY (source, id)
) STRICT;

CREATE INDEX IF NOT EXISTS posts_created ON posts(source, created_utc);

CREATE TABLE IF NOT EXISTS comments (
  source TEXT NOT NULL,
  id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  parent_id TEXT,
  author TEXT,
  body TEXT NOT NULL,
  created_utc INTEGER NOT NULL,
  score INTEGER,
  fetched_utc INTEGER NOT NULL,
  PRIMARY KEY (source, id)
) STRICT;

CREATE INDEX IF NOT EXISTS comments_post ON comments(source, post_id);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
`;

/** Opens (creating or migrating if needed) the archive at `file`, or an in-memory one for tests. */
export function openDb(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  // The daily timer and the server's "today so far" may both sync: one waits for the other's write.
  db.exec("PRAGMA busy_timeout = 30000");
  db.exec("PRAGMA synchronous = NORMAL");
  const version = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (version < VERSION) {
    transaction(db, () => {
      if (hasTable(db, "posts") && !hasColumn(db, "posts", "source")) migrateFromLocallamatop(db);
      else db.exec(SCHEMA);
      db.exec(`PRAGMA user_version = ${VERSION}`);
    });
  }
  return db;
}

/** Version 1 → 2: every row so far is r/LocalLLaMA; prefixes go, watermarks get the source's name. */
function migrateFromLocallamatop(db: Db): void {
  db.exec(`
    ALTER TABLE posts RENAME TO posts_v1;
    ALTER TABLE comments RENAME TO comments_v1;
    DROP INDEX IF EXISTS comments_link;
  `);
  db.exec(SCHEMA);
  db.exec(`
    INSERT INTO posts (source, id, created_utc, author, title, text, url, flair, score, num_comments, fetched_utc)
    SELECT 'localllama', id, created_utc, author, title, selftext, url, flair, score, num_comments, fetched_utc
    FROM posts_v1;

    INSERT INTO comments (source, id, post_id, parent_id, author, body, created_utc, score, fetched_utc)
    SELECT 'localllama', id, substr(link_id, 4),
      CASE WHEN parent_id LIKE 't1_%' THEN substr(parent_id, 4) END,
      author, body, created_utc, score, fetched_utc
    FROM comments_v1;

    DROP TABLE posts_v1;
    DROP TABLE comments_v1;

    UPDATE meta SET key = 'localllama:' || key WHERE key IN ('posts_through', 'comments_through');
  `);
}

/** Writes a page of posts; returns how many were new. */
export function upsertPosts(db: Db, source: string, posts: Post[], now: number): number {
  if (posts.length === 0) return 0;
  const before = count(db, "posts");
  const insert = db.prepare(`
    INSERT INTO posts (source, id, created_utc, author, title, text, url, flair, score, num_comments, fetched_utc)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, id) DO UPDATE SET
      created_utc = excluded.created_utc,
      author = excluded.author,
      title = excluded.title,
      text = excluded.text,
      url = excluded.url,
      flair = excluded.flair,
      score = excluded.score,
      num_comments = excluded.num_comments,
      fetched_utc = excluded.fetched_utc
  `);
  transaction(db, () => {
    for (const post of posts) {
      insert.run(
        source,
        post.id,
        post.created_utc,
        post.author,
        post.title,
        post.text,
        post.url,
        post.flair,
        post.score,
        post.num_comments,
        now,
      );
    }
  });
  return count(db, "posts") - before;
}

/** Writes a page of comments; returns how many were new. */
export function upsertComments(db: Db, source: string, comments: Comment[], now: number): number {
  if (comments.length === 0) return 0;
  const before = count(db, "comments");
  const insert = db.prepare(`
    INSERT INTO comments (source, id, post_id, parent_id, author, body, created_utc, score, fetched_utc)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, id) DO UPDATE SET
      post_id = excluded.post_id,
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
        source,
        comment.id,
        comment.post_id,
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

/**
 * Posts a comment written since `since` points at that are not stored (comments on threads older than the
 * backfill). Bounded by time because some never turn up: HN's search drops dead (flagged) stories but keeps
 * their comments, and asking for those on every run would only grow.
 */
export function missingPostIds(db: Db, source: string, since = 0): string[] {
  const rows = db
    .prepare(`
      SELECT DISTINCT c.post_id AS id
      FROM comments c
      LEFT JOIN posts p ON p.source = c.source AND p.id = c.post_id
      WHERE c.source = ? AND c.created_utc >= ? AND p.id IS NULL
    `)
    .all(source, since) as { id: string }[];
  return rows.map((row) => row.id);
}

/** How many posts and comments the archive holds, for one source or all. */
export function totals(db: Db, source?: string): { posts: number; comments: number } {
  return { posts: count(db, "posts", source), comments: count(db, "comments", source) };
}

export function getMeta(db: Db, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

function count(db: Db, table: "posts" | "comments", source?: string): number {
  const row = (
    source === undefined
      ? db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()
      : db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE source = ?`).get(source)
  ) as { n: number };
  return row.n;
}

function hasTable(db: Db, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

function hasColumn(db: Db, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some((row) => row.name === column);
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
