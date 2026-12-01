// Choosing what a day's digest can talk about, and writing it out for the model. This part is plain
// arithmetic on purpose: the model writes the summary, never the selection.
//
// A day is local midnight to midnight. Threads are ranked by activity = points + comments stored in the
// archive (counted here, not the site's num_comments: Arctic Shift archives at 1 and fills in later, but
// its comments arrive within a minute). The top `limit` become candidates; each goes into the pack with
// its text and its best comments, every item tagged with the ref the model must cite:
//
//   hn/50646108            a post
//   hn/50646108/50647000   a comment on it
//
// Best comments: top-level ones by score (Reddit) and then by how many replies they drew (HN publishes no
// comment scores, and the size of the discussion under a comment is the next best signal), each with its
// best reply. Deleted, removed and AutoModerator comments are skipped.

import type { Db } from "./db.ts";
import type { Comment, Post } from "./source.ts";

/** One post of the day, with the numbers the page shows next to it. */
export type Thread = Post & { source: string; comments: number; activity: number; ref: string };

/** A comment chosen for the pack, with how many replies it drew (all levels). */
export type PackedComment = Comment & { ref: string; replies: number; children: PackedComment[] };

export type Candidate = Thread & { picked: PackedComment[] };

export type Day = { date: string; from: number; to: number };

export type PackOptions = {
  /** How many threads the model sees. */
  limit: number;
  /** Top-level comments per thread, each with its best reply. */
  comments?: number;
  /** Characters kept of a post's text, a comment, a reply. */
  postChars?: number;
  commentChars?: number;
  replyChars?: number;
};

/** `2026-11-30` → that local day, in epoch seconds. */
export function dayOf(date: string): Day {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`expected a date like 2026-11-30, got "${date}"`);
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const from = new Date(year, month - 1, day).getTime() / 1000;
  const to = new Date(year, month - 1, day + 1).getTime() / 1000;
  return { date, from, to };
}

/** Yesterday's local date, as `YYYY-MM-DD`. */
export function yesterday(now = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
}

/** Every post of the day from one source, most active first. */
export function threadsOfDay(db: Db, source: string, day: Day): Thread[] {
  const rows = db
    .prepare(`
      SELECT p.*, (SELECT COUNT(*) FROM comments c WHERE c.source = p.source AND c.post_id = p.id) AS comments
      FROM posts p
      WHERE p.source = ? AND p.created_utc >= ? AND p.created_utc < ?
    `)
    .all(source, day.from, day.to) as (Post & { source: string; comments: number })[];
  return rows
    .map((row) => ({ ...row, activity: row.score + row.comments, ref: `${source}/${row.id}` }))
    .toSorted((a, b) => b.activity - a.activity || a.created_utc - b.created_utc);
}

/** The top threads with their best comments. */
export function candidates(db: Db, threads: Thread[], options: PackOptions): Candidate[] {
  const select = db.prepare("SELECT * FROM comments WHERE source = ? AND post_id = ?");
  return threads.slice(0, options.limit).map((thread) => {
    const comments = select.all(thread.source, thread.id) as Comment[];
    return { ...thread, picked: bestComments(thread, comments, options.comments ?? 6) };
  });
}

/** The thread's best top-level comments, each with its best reply. */
export function bestComments(thread: Thread, comments: Comment[], count: number): PackedComment[] {
  const children = new Map<string | null, Comment[]>();
  for (const comment of comments) {
    const list = children.get(comment.parent_id) ?? [];
    list.push(comment);
    children.set(comment.parent_id, list);
  }
  const sizes = new Map<string, number>();
  const size = (id: string): number => {
    const known = sizes.get(id);
    if (known !== undefined) return known;
    sizes.set(id, 0); // a cycle in bad data must not recurse forever
    let total = 0;
    for (const child of children.get(id) ?? []) total += 1 + size(child.id);
    sizes.set(id, total);
    return total;
  };
  const pack = (comment: Comment, replies: PackedComment[]): PackedComment => ({
    ...comment,
    ref: `${thread.source}/${thread.id}/${comment.id}`,
    replies: size(comment.id),
    children: replies,
  });
  const best = (list: Comment[]): Comment[] =>
    list
      .filter(worthReading)
      .toSorted(
        (a, b) => (b.score ?? 0) - (a.score ?? 0) || size(b.id) - size(a.id) || a.created_utc - b.created_utc,
      );

  return best(children.get(null) ?? [])
    .slice(0, count)
    .map((top) => {
      const reply = best(children.get(top.id) ?? [])[0];
      return pack(top, reply ? [pack(reply, [])] : []);
    });
}

function worthReading(comment: Comment): boolean {
  const body = comment.body.trim();
  return body !== "" && body !== "[deleted]" && body !== "[removed]" && comment.author !== "AutoModerator";
}

/** The pack: one Markdown document the model reads, every thread and comment tagged with its ref. */
export function packText(label: string, day: Day, picked: Candidate[], options: PackOptions): string {
  const postChars = options.postChars ?? 1500;
  const commentChars = options.commentChars ?? 600;
  const replyChars = options.replyChars ?? 300;
  const lines = [`# ${label}, ${day.date}: the ${picked.length} most active threads`, ""];
  for (const thread of picked) {
    lines.push(`## [${thread.ref}] ${thread.title}`);
    const facts = [
      `${thread.score} points`,
      `${thread.comments} comments`,
      thread.flair,
      thread.author ? `by ${thread.author}` : null,
      thread.url ? `links to ${thread.url}` : null,
    ].filter(Boolean);
    lines.push(facts.join(" · "));
    if (thread.text?.trim()) lines.push("", clip(thread.text, postChars));
    if (thread.picked.length > 0) lines.push("", "Comments:");
    for (const comment of thread.picked) {
      lines.push(`- [${comment.ref}] ${describe(comment)}: ${oneLine(clip(comment.body, commentChars))}`);
      for (const reply of comment.children) {
        lines.push(`  - [${reply.ref}] ${describe(reply)}: ${oneLine(clip(reply.body, replyChars))}`);
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}

function describe(comment: PackedComment): string {
  const parts = [comment.author ?? "[deleted]"];
  if (comment.score !== null) parts.push(`${comment.score} points`);
  if (comment.replies > 0) parts.push(`${comment.replies} replies`);
  return `(${parts.join(", ")})`;
}

/** Cuts at a word boundary and says so. */
export function clip(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const cut = trimmed.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${space > max * 0.6 ? cut.slice(0, space) : cut}…`;
}

function oneLine(text: string): string {
  return text.replace(/\s*\n+\s*/g, " / ");
}
