// The data source: Arctic Shift's archive of Reddit (arctic-shift.photon-reddit.com). Reddit itself
// refuses this machine — 403 on the site, the JSON API, RSS and every mirror tried — and this archive
// serves the same records, a minute or two behind.
//
// Requests are sequential and paced: the API is free, answers "Timeout. Maybe slow down a bit" when
// pushed, and a week-long backfill is a few hundred pages. Failures are retried with backoff, so a run
// survives a rate limit instead of losing the pages it already committed.

const BASE = "https://arctic-shift.photon-reddit.com/api";

/** The subreddit this archive is for. */
export const SUBREDDIT = "LocalLLaMA";

/** One post, as stored. */
export type Post = {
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

/** One comment, flat: parent_id is what rebuilds a thread. */
export type Comment = {
  id: string;
  link_id: string;
  parent_id: string | null;
  author: string | null;
  body: string;
  created_utc: number;
  score: number;
};

export type Range = { after: number; before: number };

/** Where the sync reads from; tests pass a fake. */
export interface Source {
  posts(range: Range): AsyncGenerator<Post[]>;
  comments(range: Range): AsyncGenerator<Comment[]>;
  postsByIds(ids: string[]): Promise<Post[]>;
}

export type JsonRequest = (url: URL) => Promise<{ data: unknown; error?: string; retryAfterMs?: number }>;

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

export type ClientOptions = {
  /** Minimum gap between requests, ms: the archive asks for a couple per second at most. */
  gapMs?: number;
  /** Base backoff, ms; tests set 0. */
  retryMs?: number;
  /** Injected in tests; the default talks to the archive. */
  request?: JsonRequest;
  /** Progress lines (retries), for the CLI. */
  log?: (line: string) => void;
};

export class ArcticClient implements Source {
  #gapMs: number;
  #retryMs: number;
  #request: JsonRequest;
  #log: (line: string) => void;
  #lastRequest = 0;

  constructor(options: ClientOptions = {}) {
    this.#gapMs = options.gapMs ?? 1000;
    this.#retryMs = options.retryMs ?? 2000;
    this.#request = options.request ?? defaultRequest;
    this.#log = options.log ?? (() => {});
  }

  posts(range: Range): AsyncGenerator<Post[]> {
    return this.#pages<Post>("/posts/search", { subreddit: SUBREDDIT, fields: POST_FIELDS }, range);
  }

  comments(range: Range): AsyncGenerator<Comment[]> {
    // No `fields` here: asking for a subset made the archive answer "Timeout. Maybe slow down a bit"
    // far more often, and the full records are only a few KB each.
    return this.#pages<Comment>("/comments/search", { subreddit: SUBREDDIT }, range);
  }

  async postsByIds(ids: string[]): Promise<Post[]> {
    const posts: Post[] = [];
    // The endpoint takes 500 ids at a time; one request per chunk, same pacing.
    for (let index = 0; index < ids.length; index += 500) {
      const chunk = ids.slice(index, index + 500);
      const rows = await this.#json<Post[]>("/posts/ids", { ids: chunk.join(","), fields: POST_FIELDS });
      posts.push(...rows);
    }
    return posts;
  }

  async #json<T>(path: string, params: Record<string, string | number>): Promise<T> {
    const url = new URL(BASE + path);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));

    let reason = "";
    for (let attempt = 0; attempt < 6; attempt++) {
      await this.#pace();
      const result = await this.#request(url);
      if (result.data !== null && result.data !== undefined) return result.data as T;
      reason = result.error ?? "empty response";
      const wait = result.retryAfterMs ?? this.#retryMs * 2 ** attempt;
      this.#log(`retry ${attempt + 1}/6 in ${Math.round(wait / 1000)}s: ${reason}`);
      await sleep(wait);
    }
    throw new Error(`${path}: ${reason} (gave up after 6 tries)`);
  }

  async #pace(): Promise<void> {
    const wait = this.#lastRequest + this.#gapMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.#lastRequest = Date.now();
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
        limit: 100,
      });
      if (page.length === 0) return;
      yield page;
      const newest = page[page.length - 1]!.created_utc;
      // `after` is exclusive in practice; an inclusive server would replay the boundary second forever,
      // so step over it. A page holds 100 items, so only a pathological burst loses anything there.
      after = newest > after ? newest : after + 1;
    }
  }
}

/** Talks to the archive: one request, no retry (the client decides). */
const defaultRequest: JsonRequest = async (url) => {
  let response: Response;
  try {
    response = await fetch(url, { headers: { "user-agent": "locallamatop/0.1 (personal archive)" } });
  } catch (error) {
    return { data: null, error: `network: ${(error as Error).message}` };
  }

  const text = await response.text();
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  const retryAfterMs = reset > 0 ? reset * 1000 : undefined;

  // A wrong endpoint or subreddit: retrying cannot help.
  if (response.status === 400 || response.status === 403 || response.status === 404) {
    throw new Error(`arctic ${url.pathname}: http ${response.status} ${text.slice(0, 200)}`);
  }

  let body: { data?: unknown; error?: string } | null = null;
  try {
    body = JSON.parse(text) as { data?: unknown; error?: string };
  } catch {
    // Not JSON (a proxy error page): the status below says enough.
  }

  if (body?.data !== null && body?.data !== undefined) return { data: body.data };
  // 422 "Timeout. Maybe slow down a bit" and 5xx come through here, retryable like a 429.
  return { data: null, error: body?.error ?? `http ${response.status}`, retryAfterMs };
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
