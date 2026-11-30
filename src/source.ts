// What every source (r/LocalLLaMA through Arctic Shift, Hacker News through Algolia) hands the sync: posts
// and comments in one shape, so storage, sync and the digest don't care where they came from.
//
// Ids are the site's own (Reddit base-36, HN numbers) without Reddit's `t3_`/`t1_` prefixes; the `source`
// column in the database keeps them apart.

/** One post (a Reddit submission, an HN story), as stored. */
export type Post = {
  id: string;
  created_utc: number;
  author: string | null;
  title: string;
  /** Reddit's selftext (Markdown) or an HN Ask/Show text (converted from HTML). */
  text: string | null;
  /** Where the post links; Reddit self posts link to themselves, an Ask HN has none. */
  url: string | null;
  /** Reddit flair, or "Ask HN" / "Show HN". */
  flair: string | null;
  score: number;
  num_comments: number;
};

/** One comment, flat: post_id and parent_id rebuild the thread. */
export type Comment = {
  id: string;
  post_id: string;
  /** The comment this answers; null for a top-level comment. */
  parent_id: string | null;
  author: string | null;
  body: string;
  created_utc: number;
  /** Null where the site doesn't publish comment scores (Hacker News). */
  score: number | null;
};

/** Epoch seconds, `after` inclusive, `before` exclusive. */
export type Range = { after: number; before: number };

/** Where the sync reads from; tests pass a fake. Pages come oldest first. */
export interface Source {
  /** Short key: the `source` column and the prefix of its watermarks. */
  readonly name: string;
  /** For people: "r/LocalLLaMA", "Hacker News". */
  readonly label: string;
  posts(range: Range): AsyncGenerator<Post[]>;
  comments(range: Range): AsyncGenerator<Comment[]>;
  postsByIds(ids: string[]): Promise<Post[]>;
}
