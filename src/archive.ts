// What an agent may read of digest's data, as plain text with refs to cite: one thread, a day's threads, a
// read-only query, what a day's digest said, which days there are, and how fresh the archive is. Shared by the
// in-app chat's tools (app/chat-tools.ts, over MCP) and the command line (app/cli.ts, which an agent outside
// the app runs through digest's skill, skill/SKILL.md). The archive is always opened read-only here.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fullDays, listDays, partialDays } from "./days.ts";
import { bestComments, dayOf, threadsOfDay, type Thread } from "./pack.ts";
import type { Comment, Post } from "./source.ts";
import type { Summary } from "./summary.ts";

export const SOURCES = ["hn", "localllama"] as const;

/** Rows a query may return before the answer is cut, so a careless query can't flood the model. */
export const MAX_ROWS = 200;

/** The archive, read-only: nothing an agent is talked into can change it. */
export function openArchive(file: string): DatabaseSync {
  if (!existsSync(file)) throw new Error(`no archive at ${file} (sync first: digest sync)`);
  return new DatabaseSync(file, { readOnly: true });
}

function sourceOf(source: string): string {
  if (!(SOURCES as readonly string[]).includes(source))
    throw new Error(`source is ${SOURCES.join(" or ")}, not "${source}"`);
  return source;
}

const utc = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

/** One thread: the post, its numbers, its text and its best comments, each with its ref. */
export function thread(db: DatabaseSync, ref: string): string {
  const [source, id] = ref.split("/");
  if (!source || !id) throw new Error(`a ref looks like hn/50646108 or localllama/1y9gsrf, not "${ref}"`);
  const post = db.prepare("SELECT * FROM posts WHERE source = ? AND id = ?").get(source, id) as
    | Post
    | undefined;
  if (!post) throw new Error(`no thread ${ref} in the archive`);
  const comments = db
    .prepare("SELECT * FROM comments WHERE source = ? AND post_id = ?")
    .all(source, id) as Comment[];
  const picked = bestComments({ ...post, source } as Thread, comments, 12);
  const lines = [
    `[${ref}] ${post.title}`,
    [
      `${post.score} points`,
      `${comments.length} comments archived`,
      post.flair,
      post.author ? `by ${post.author}` : null,
      `posted ${utc(post.created_utc)}`,
      post.url ? `links to ${post.url}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  ];
  if (post.text?.trim()) lines.push("", post.text.slice(0, 6000));
  lines.push("", "Best comments (most replied-to / highest scored first):");
  for (const comment of picked) {
    lines.push(`- [${ref}/${comment.id}] ${comment.author ?? "[deleted]"}: ${comment.body.slice(0, 1500)}`);
    for (const reply of comment.children) {
      lines.push(`  - [${ref}/${reply.id}] ${reply.author ?? "[deleted]"}: ${reply.body.slice(0, 800)}`);
    }
  }
  return lines.join("\n");
}

/** A day's threads from one source, most active first (up to `limit`), with refs and numbers. */
export function day(db: DatabaseSync, date: string, source: string, limit = 60): string {
  const threads = threadsOfDay(db, sourceOf(source), dayOf(date)).slice(0, limit);
  if (threads.length === 0) return `Nothing archived for ${source} on ${date}.`;
  return threads
    .map(
      (t) => `[${t.ref}] ${t.title} — ${t.score} points, ${t.comments} comments${t.url ? ` — ${t.url}` : ""}`,
    )
    .join("\n");
}

/** A read-only query (SELECT or WITH), its rows one JSON object a line, cut at MAX_ROWS. */
export function sql(db: DatabaseSync, query: string): string {
  if (!/^\s*(select|with)\b/i.test(query)) throw new Error("only SELECT queries");
  const rows = db.prepare(query).all() as Record<string, unknown>[];
  const shown = rows.slice(0, MAX_ROWS).map((row) => JSON.stringify(row));
  if (rows.length > MAX_ROWS) shown.push(`… ${rows.length - MAX_ROWS} more rows not shown`);
  return shown.length > 0 ? shown.join("\n") : "no rows";
}

type Saved = { agent?: string; created?: number; summary: Summary };

/**
 * What the digest of a day said, for one source or every source it has: the highlights, then each section's
 * items (headline, gist, detail) with the threads they cover, their titles and numbers from the archive.
 */
export function digest(db: DatabaseSync, digests: string, date: string, source?: string): string {
  dayOf(date); // checks the date
  const folder = join(digests, date);
  const sources = source ? [sourceOf(source)] : SOURCES.filter((s) => existsSync(join(folder, `${s}.json`)));
  if (sources.length === 0 || !existsSync(join(folder, `${sources[0]}.json`))) {
    return `No digest of ${source ?? "any source"} for ${date}. Days with one: digest days.`;
  }
  const asOf = partialDays(digests)[date];
  const title = db.prepare("SELECT title, score, num_comments FROM posts WHERE source = ? AND id = ?");
  const parts: string[] = [];
  for (const name of sources) {
    const saved = JSON.parse(readFileSync(join(folder, `${name}.json`), "utf8")) as Saved;
    const lines = [
      `# ${name}, ${date}${asOf ? ` (so far: made ${new Date(asOf * 1000).toLocaleString()})` : ""}`,
    ];
    if (saved.agent) lines.push(`Written by ${saved.agent}.`);
    lines.push("", "Highlights:", ...saved.summary.highlights.map((line) => `- ${line}`));
    for (const section of saved.summary.sections) {
      lines.push("", `## ${section.title}`);
      for (const item of section.items) {
        lines.push("", `### ${item.headline}`, item.gist);
        if (item.detail) lines.push(item.detail);
        for (const ref of item.threads) {
          const [src, id] = ref.split("/");
          const post = title.get(src!, id!) as
            | { title: string; score: number; num_comments: number }
            | undefined;
          lines.push(
            post
              ? `- [${ref}] ${post.title} (${post.score} points, ${post.num_comments} comments)`
              : `- [${ref}]`,
          );
        }
      }
    }
    parts.push(lines.join("\n"));
  }
  return parts.join("\n\n");
}

/** The days with a digest (and which were made before they were over), and the archived days without one. */
export function days(db: DatabaseSync, digests: string): string {
  const made = listDays(digests);
  const partial = partialDays(digests);
  const counts = db
    .prepare(
      "SELECT date(created_utc, 'unixepoch', 'localtime') AS day, COUNT(*) AS posts FROM posts GROUP BY day",
    )
    .all() as { day: string; posts: number }[];
  const missing = fullDays(counts).filter((d) => !made.includes(d));
  const lines = ["Days with a digest:"];
  if (made.length === 0) lines.push("- none yet");
  for (const d of made) {
    lines.push(
      `- ${d}${d in partial ? ` (so far: made ${new Date(partial[d]! * 1000).toLocaleString()})` : ""}`,
    );
  }
  lines.push("", "Archived, no digest yet (made in the app, or the morning run):");
  lines.push(missing.length > 0 ? missing.map((d) => `- ${d}`).join("\n") : "- none");
  return lines.join("\n");
}

/** How fresh the archive is: each source's newest post and comment, and how many it holds. */
export function status(db: DatabaseSync, now = Date.now() / 1000): string {
  const meta = db.prepare("SELECT value FROM meta WHERE key = ?");
  const count = db.prepare(
    "SELECT (SELECT COUNT(*) FROM posts WHERE source = ?) AS posts, (SELECT COUNT(*) FROM comments WHERE source = ?) AS comments",
  );
  const ago = (seconds: number) => {
    const hours = (now - seconds) / 3600;
    return hours < 1 ? `${Math.round(hours * 60)} min ago` : `${hours.toFixed(1)} h ago`;
  };
  return SOURCES.map((source) => {
    const through = (key: string) => {
      const row = meta.get(`${source}:${key}`) as { value: string } | undefined;
      return row ? Number(row.value) : null;
    };
    const posts = through("posts_through");
    const comments = through("comments_through");
    const { posts: p, comments: c } = count.get(source, source) as { posts: number; comments: number };
    if (posts === null) return `${source}: never synced`;
    return (
      `${source}: posts through ${utc(posts)} (${ago(posts)}), comments through ` +
      `${comments === null ? "—" : `${utc(comments)} (${ago(comments)})`}; ${p} posts, ${c} comments archived`
    );
  }).join("\n");
}
