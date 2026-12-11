// r/LocalLLaMA, through Arctic Shift's archive of Reddit (arctic-shift.photon-reddit.com). Reddit itself
// refuses this machine — 403 on the site, the JSON API, RSS and every mirror tried — and this archive
// serves the same records, a minute or two behind. It archives a post or comment at score 1 and fills in
// the real score over ~36 h, which is what the sync's refresh window is for.
//
// Requests are sequential and paced: the API is free and answers "Timeout. Maybe slow down a bit" (http
// 422) when pushed or just busy, to any request at random, so each one is retried many times. Pages are `limit=auto`: 100 to 1,000 items, as many as the server has room for,
// so a quiet archive takes a week-long backfill in a few dozen pages and a busy one in a few hundred.

import { getJson, PacedRequests, type ClientOptions, type JsonRequest } from "./http.ts";
import type { Comment, Post, Range, Source } from "./source.ts";

const BASE = "https://arctic-shift.photon-reddit.com/api";

/** The subreddit this source reads. */
export const SUBREDDIT = "LocalLLaMA";

/** A post as the archive returns it (the fields asked for). */
type RawPost = {
  id: string;
  created_utc: number;
  author: string | null;
  title: string;
  selftext: string | null;
  url: string | null;
  link_flair_text: string | null;
  score: number;
  num_comments: number;
};

/** A comment as the archive returns it; `link_id` is `t3_<post>`, `parent_id` `t3_…` or `t1_<comment>`. */
type RawComment = {
  id: string;
  link_id: string;
  parent_id: string | null;
  author: string | null;
  body: string;
  created_utc: number;
  score: number;
};

const POST_FIELDS = [
  "author",
  "created_utc",
  "id",
  "link_flair_text",
  "num_comments",
  "score",
  "selftext",
  "title",
  "url",
].join(",");

export class ArcticClient implements Source {
  readonly name = "localllama";
  readonly label = `r/${SUBREDDIT}`;
  #requests: PacedRequests;

  constructor(options: ClientOptions = {}) {
    // The archive asks for a couple of requests per second at most. When busy it turns away a fifth to a
    // half of requests at random, whatever their size; a catch-up is ~100 pages, so 6 tries a page lost
    // most long syncs. 15 tries, waits doubling from 2 s to at most 30 s: ~5 min before giving up a page.
    this.#requests = new PacedRequests(options, {
      gapMs: 1000,
      request: arcticRequest,
      tries: 15,
      maxRetryMs: 30_000,
    });
  }

  async *posts(range: Range): AsyncGenerator<Post[]> {
    const pages = this.#pages<RawPost>("/posts/search", { subreddit: SUBREDDIT, fields: POST_FIELDS }, range);
    for await (const page of pages) yield page.map(toPost);
  }

  async *comments(range: Range): AsyncGenerator<Comment[]> {
    // No `fields` here: asking for a subset made the archive answer "Timeout. Maybe slow down a bit"
    // far more often, and the full records are only a few KB each.
    for await (const page of this.#pages<RawComment>("/comments/search", { subreddit: SUBREDDIT }, range)) {
      yield page.map(toComment);
    }
  }

  async postsByIds(ids: string[]): Promise<Post[]> {
    const posts: Post[] = [];
    // The endpoint takes 500 ids at a time; one request per chunk, same pacing.
    for (let index = 0; index < ids.length; index += 500) {
      const chunk = ids.slice(index, index + 500);
      const rows = await this.#json<RawPost[]>("/posts/ids", { ids: chunk.join(","), fields: POST_FIELDS });
      posts.push(...rows.map(toPost));
    }
    return posts;
  }

  #json<T>(path: string, params: Record<string, string | number>): Promise<T> {
    const url = new URL(BASE + path);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    return this.#requests.get<T>(url);
  }

  async *#pages<T extends { created_utc: number }>(
    path: string,
    params: Record<string, string | number>,
    range: Range,
  ): AsyncGenerator<T[]> {
    let after = range.after;
    while (after < range.before) {
      const page = await this.#json<T[]>(path, {
        ...params,
        after,
        before: range.before,
        sort: "asc",
        // 100 to 1,000 items, by the server's capacity: never fewer than a fixed 100, so fewer requests
        // to be turned away
        limit: "auto",
      });
      if (page.length === 0) return;
      yield page;
      const newest = page[page.length - 1]!.created_utc;
      // `after` is exclusive in practice; an inclusive server would replay the boundary second forever,
      // so step over it. A page holds at least 100 items, so only a pathological burst loses anything there.
      after = newest > after ? newest : after + 1;
    }
  }
}

function toPost(raw: RawPost): Post {
  return {
    id: raw.id,
    created_utc: raw.created_utc,
    author: raw.author,
    title: raw.title,
    text: raw.selftext,
    url: raw.url,
    flair: raw.link_flair_text,
    score: raw.score,
    num_comments: raw.num_comments,
  };
}

function toComment(raw: RawComment): Comment {
  return {
    id: raw.id,
    post_id: unprefix(raw.link_id),
    parent_id: raw.parent_id?.startsWith("t1_") ? unprefix(raw.parent_id) : null,
    author: raw.author,
    body: raw.body,
    created_utc: raw.created_utc,
    score: raw.score,
  };
}

/** `t3_abc` → `abc`. */
function unprefix(id: string): string {
  return id.replace(/^t\d_/, "");
}

/** The archive wraps every answer in `{ data }`, or `{ error }` ("Timeout. Maybe slow down a bit"). */
const arcticRequest: JsonRequest = async (url) => {
  const answer = await getJson(url, "digest/0.1 (personal archive)");
  if (answer.data === null) return answer;
  const body = answer.data as { data?: unknown; error?: string };
  if (body.data !== null && body.data !== undefined) return { data: body.data };
  return { data: null, error: body.error ?? "no data" };
};
