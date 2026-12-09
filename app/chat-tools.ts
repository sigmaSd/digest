// The chat's tools: what an agent may read of the archive. Started by the agent itself (acp-chat passes it as
// a tool server), with the archive opened read-only — the agent reads comments and web pages written by
// strangers, so nothing it is talked into can change the data.
//
//   thread(ref)   one thread: the post, its numbers, its text and its best comments, with refs
//   day(date)     a day's threads, most active first, with their refs and numbers
//   sql(query)    a read-only query on the archive (SELECT only), for anything else
//
// The same readers serve the command line (app/cli.ts): src/archive.ts. DIGEST_DB names the archive (the chat
// command sets it).

import { serveTools } from "@sigmasd/acp-chat/tools";
import { day, openArchive, sql, thread } from "../src/archive.ts";
import { dataPaths } from "../src/place.ts";

const db = openArchive(process.env.DIGEST_DB ?? dataPaths().db);

serveTools({ name: "digest", version: "0.1.0" }, [
  {
    name: "thread",
    description:
      "Read one thread from the archive: the post (title, points, link, text) and its best comments, each with a ref to cite. ref is like hn/50646108 or localllama/1y9gsrf.",
    input: { ref: { type: "string" } },
    run: ({ ref }) => thread(db, String(ref)),
  },
  {
    name: "day",
    description:
      "List one day's threads from one source, most active first (up to 60), with refs, points and comment counts. date is YYYY-MM-DD (local day); source is hn or localllama.",
    input: { date: { type: "string" }, source: { type: "string", enum: ["hn", "localllama"] } },
    run: ({ date, source }) => day(db, String(date), String(source)),
  },
  {
    name: "sql",
    description:
      "Run a read-only SQLite query on the archive. Tables: posts(source, id, created_utc, author, title, text, url, flair, score, num_comments, fetched_utc) and comments(source, id, post_id, parent_id, author, body, created_utc, score, fetched_utc). source is 'hn' or 'localllama'; times are epoch seconds UTC; parent_id is null for top-level comments. Up to 200 rows are returned.",
    input: { query: { type: "string" } },
    run: ({ query }) => sql(db, String(query)),
  },
]);
