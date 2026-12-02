// The chat's tools: what an agent may read of the archive. Started by the agent itself (acp-chat passes it as
// a tool server), with the archive opened read-only — the agent reads comments and web pages written by
// strangers, so nothing it is talked into can change the data.
//
//   thread(ref)   one thread: the post, its numbers, its text and its best comments, with refs
//   day(date)     a day's threads, most active first, with their refs and numbers
//   sql(query)    a read-only query on the archive (SELECT only), for anything else
//
// DIGEST_DB names the archive (the chat command sets it).

import { DatabaseSync } from "node:sqlite";
import { serveTools } from "@sigmasd/acp-chat/tools";
import { bestComments, dayOf, threadsOfDay, type Thread } from "../src/pack.ts";
import { dataPaths } from "../src/place.ts";
import type { Comment, Post } from "../src/source.ts";

const db = new DatabaseSync(process.env.DIGEST_DB ?? dataPaths().db, { readOnly: true });

/** Rows a query may return before the answer is cut, so a careless query can't flood the model. */
const MAX_ROWS = 200;

function thread(ref: string): string {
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
      `posted ${new Date(post.created_utc * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`,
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

function day(date: string, source: string): string {
  const threads = threadsOfDay(db, source, dayOf(date)).slice(0, 60);
  if (threads.length === 0) return `Nothing archived for ${source} on ${date}.`;
  return threads
    .map(
      (t) => `[${t.ref}] ${t.title} — ${t.score} points, ${t.comments} comments${t.url ? ` — ${t.url}` : ""}`,
    )
    .join("\n");
}

function sql(query: string): string {
  if (!/^\s*(select|with)\b/i.test(query)) throw new Error("only SELECT queries");
  const rows = db.prepare(query).all() as Record<string, unknown>[];
  const shown = rows.slice(0, MAX_ROWS).map((row) => JSON.stringify(row));
  if (rows.length > MAX_ROWS) shown.push(`… ${rows.length - MAX_ROWS} more rows not shown`);
  return shown.length > 0 ? shown.join("\n") : "no rows";
}

serveTools({ name: "digest", version: "0.1.0" }, [
  {
    name: "thread",
    description:
      "Read one thread from the archive: the post (title, points, link, text) and its best comments, each with a ref to cite. ref is like hn/50646108 or localllama/1y9gsrf.",
    input: { ref: { type: "string" } },
    run: ({ ref }) => thread(String(ref)),
  },
  {
    name: "day",
    description:
      "List one day's threads from one source, most active first (up to 60), with refs, points and comment counts. date is YYYY-MM-DD (local day); source is hn or localllama.",
    input: { date: { type: "string" }, source: { type: "string", enum: ["hn", "localllama"] } },
    run: ({ date, source }) => day(String(date), String(source)),
  },
  {
    name: "sql",
    description:
      "Run a read-only SQLite query on the archive. Tables: posts(source, id, created_utc, author, title, text, url, flair, score, num_comments, fetched_utc) and comments(source, id, post_id, parent_id, author, body, created_utc, score, fetched_utc). source is 'hn' or 'localllama'; times are epoch seconds UTC; parent_id is null for top-level comments. Up to 200 rows are returned.",
    input: { query: { type: "string" } },
    run: ({ query }) => sql(String(query)),
  },
]);
