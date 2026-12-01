// Hacker News, through its Algolia search API (hn.algolia.com/api/v1). Unlike Reddit it answers this machine
// directly, has live points and comment counts, and allows 10,000 requests an hour per IP.
//
// Everything is read, not only AI: every story (Ask/Show HN and polls included; job ads aren't discussions)
// and every comment. That is ~800 stories and ~8–12k comments a day.
//
// `search_by_date` returns newest first and at most 1000 hits per query, so a range is walked oldest first
// in time windows (6 h for stories, 1 h for comments, ~500 hits each), and a window holding more than one
// page is halved until it fits. Each window comes back as one page, sorted oldest first.

import { htmlToText } from "./html.ts";
import { getJson, PacedRequests, type ClientOptions } from "./http.ts";
import type { Comment, Post, Range, Source } from "./source.ts";

const BASE = "https://hn.algolia.com/api/v1/search_by_date";
const PAGE = 1000;

type Hit = { objectID: string; created_at_i: number; author?: string | null; _tags?: string[] };

type StoryHit = Hit & {
  title?: string | null;
  url?: string | null;
  story_text?: string | null;
  points?: number | null;
  num_comments?: number | null;
};

type CommentHit = Hit & { story_id?: number | null; parent_id?: number | null; comment_text?: string | null };

type SearchAnswer<T> = { hits: T[]; nbHits: number };

const STORY_FIELDS = "objectID,created_at_i,author,title,url,story_text,points,num_comments,_tags";
const COMMENT_FIELDS = "objectID,created_at_i,author,story_id,parent_id,comment_text";

/** HN's own tags for the kinds of post that get a label. */
const FLAIRS: Record<string, string> = {
  ask_hn: "Ask HN",
  show_hn: "Show HN",
  launch_hn: "Launch HN",
  poll: "Poll",
};

export type HnOptions = ClientOptions & {
  /** Window sizes in seconds; tests make them small. */
  storyWindow?: number;
  commentWindow?: number;
};

export class HnClient implements Source {
  readonly name = "hn";
  readonly label = "Hacker News";
  #requests: PacedRequests;
  #storyWindow: number;
  #commentWindow: number;

  constructor(options: HnOptions = {}) {
    // 10,000 an hour is one every 0.36 s; 0.4 s stays under it with a whole run to spare.
    this.#requests = new PacedRequests(options, {
      gapMs: 400,
      request: (url) => getJson(url, "digest/0.1 (personal archive)"),
    });
    this.#storyWindow = options.storyWindow ?? 6 * 3600;
    this.#commentWindow = options.commentWindow ?? 3600;
  }

  async *posts(range: Range): AsyncGenerator<Post[]> {
    for await (const hits of this.#windows<StoryHit>(
      "(story,poll)",
      STORY_FIELDS,
      range,
      this.#storyWindow,
    )) {
      yield hits.map(toPost);
    }
  }

  async *comments(range: Range): AsyncGenerator<Comment[]> {
    for await (const hits of this.#windows<CommentHit>(
      "comment",
      COMMENT_FIELDS,
      range,
      this.#commentWindow,
    )) {
      yield hits.filter((hit) => hit.story_id != null).map(toComment);
    }
  }

  async postsByIds(ids: string[]): Promise<Post[]> {
    const posts: Post[] = [];
    // Every item in a thread carries its story's `story_<id>` tag, so the type has to be asked for too.
    for (let index = 0; index < ids.length; index += 100) {
      const tags = `(story,poll),(${ids
        .slice(index, index + 100)
        .map((id) => `story_${id}`)
        .join(",")})`;
      const answer = await this.#search<StoryHit>({ tags, attributesToRetrieve: STORY_FIELDS });
      posts.push(...answer.hits.map(toPost));
    }
    return posts;
  }

  async *#windows<T extends Hit>(
    tags: string,
    fields: string,
    range: Range,
    window: number,
  ): AsyncGenerator<T[]> {
    let start = range.after;
    let size = window;
    while (start < range.before) {
      const end = Math.min(start + size, range.before);
      const answer = await this.#search<T>({
        tags,
        attributesToRetrieve: fields,
        numericFilters: `created_at_i>=${start},created_at_i<${end}`,
      });
      // More than one page in this window: halve it and ask again (a single second can't be split, and
      // never holds 1000 items).
      if (answer.nbHits > answer.hits.length && end - start > 1) {
        size = Math.max(1, Math.floor((end - start) / 2));
        continue;
      }
      if (answer.hits.length > 0) yield answer.hits.toSorted((a, b) => a.created_at_i - b.created_at_i);
      start = end;
      size = Math.min(window, size * 2);
    }
  }

  #search<T>(params: Record<string, string>): Promise<SearchAnswer<T>> {
    const url = new URL(BASE);
    for (const [key, value] of Object.entries({ ...params, hitsPerPage: String(PAGE) })) {
      url.searchParams.set(key, value);
    }
    return this.#requests.get<SearchAnswer<T>>(url);
  }
}

function toPost(hit: StoryHit): Post {
  const flair = (hit._tags ?? []).map((tag) => FLAIRS[tag]).find((label) => label !== undefined);
  return {
    id: hit.objectID,
    created_utc: hit.created_at_i,
    author: hit.author ?? null,
    title: hit.title ?? "",
    text: hit.story_text ? htmlToText(hit.story_text) : null,
    url: hit.url || null,
    flair: flair ?? null,
    score: hit.points ?? 0,
    num_comments: hit.num_comments ?? 0,
  };
}

function toComment(hit: CommentHit): Comment {
  const story = String(hit.story_id);
  const parent = hit.parent_id == null ? null : String(hit.parent_id);
  return {
    id: hit.objectID,
    post_id: story,
    parent_id: parent === story ? null : parent,
    author: hit.author ?? null,
    body: hit.comment_text ? htmlToText(hit.comment_text) : "",
    created_utc: hit.created_at_i,
    score: null,
  };
}
