// The Hacker News client against a fake Algolia: windows walk forward, a crowded window is split, hits
// become posts and comments in the shared shape, and HN's HTML becomes text.

import { expect, test } from "vite-plus/test";
import type { JsonRequest } from "../src/http.ts";
import { HnClient } from "../src/hn.ts";
import { htmlToText } from "../src/html.ts";

/** Answers a search from `items`, honouring the created_at_i filter and a page size of `page`. */
function fakeAlgolia(items: Record<string, unknown>[], calls: URL[], page = 1000): JsonRequest {
  return (url) => {
    calls.push(url);
    const filters = url.searchParams.get("numericFilters") ?? "";
    const from = Number(/created_at_i>=(\d+)/.exec(filters)?.[1] ?? -Infinity);
    const to = Number(/created_at_i<(\d+)/.exec(filters)?.[1] ?? Infinity);
    const matching = items
      .filter((item) => (item.created_at_i as number) >= from && (item.created_at_i as number) < to)
      .toSorted((a, b) => (b.created_at_i as number) - (a.created_at_i as number));
    return Promise.resolve({ data: { hits: matching.slice(0, page), nbHits: matching.length } });
  };
}

function story(id: number, created: number, extra: Record<string, unknown> = {}) {
  return {
    objectID: String(id),
    created_at_i: created,
    title: `story ${id}`,
    points: 10,
    num_comments: 2,
    ...extra,
  };
}

test("hn posts: windows walk oldest first and each comes back sorted oldest first", async () => {
  const calls: URL[] = [];
  const client = new HnClient({
    gapMs: 0,
    retryMs: 0,
    storyWindow: 100,
    request: fakeAlgolia([story(3, 150), story(1, 10), story(2, 50)], calls),
  });

  const pages: string[][] = [];
  for await (const page of client.posts({ after: 0, before: 200 })) pages.push(page.map((post) => post.id));

  expect(pages).toEqual([["1", "2"], ["3"]]);
  expect(calls.map((url) => url.searchParams.get("numericFilters"))).toEqual([
    "created_at_i>=0,created_at_i<100",
    "created_at_i>=100,created_at_i<200",
  ]);
  expect(calls[0]!.searchParams.get("tags")).toBe("(story,poll)");
});

test("hn posts: a window with more than one page of hits is halved until it fits", async () => {
  const calls: URL[] = [];
  const client = new HnClient({
    gapMs: 0,
    retryMs: 0,
    storyWindow: 100,
    request: fakeAlgolia([story(1, 10), story(2, 20), story(3, 60), story(4, 70)], calls, 2),
  });

  const ids: string[] = [];
  for await (const page of client.posts({ after: 0, before: 100 })) ids.push(...page.map((post) => post.id));

  expect(ids).toEqual(["1", "2", "3", "4"]);
  expect(calls.map((url) => url.searchParams.get("numericFilters"))).toEqual([
    "created_at_i>=0,created_at_i<100",
    "created_at_i>=0,created_at_i<50",
    "created_at_i>=50,created_at_i<100",
  ]);
});

test("hn posts: Ask HN gets a label and its text, a link post keeps its URL", async () => {
  const client = new HnClient({
    gapMs: 0,
    retryMs: 0,
    request: fakeAlgolia(
      [
        story(1, 10, { _tags: ["story", "ask_hn"], story_text: "Why<p>Because &amp; so" }),
        story(2, 20, { url: "https://example.com", points: null }),
      ],
      [],
    ),
  });

  const posts = [];
  for await (const page of client.posts({ after: 0, before: 100 })) posts.push(...page);

  expect(posts[0]).toMatchObject({ flair: "Ask HN", text: "Why\n\nBecause & so", url: null });
  expect(posts[1]).toMatchObject({ flair: null, text: null, url: "https://example.com", score: 0 });
});

test("hn comments: a reply keeps its parent, a top-level comment has none, and there is no score", async () => {
  const client = new HnClient({
    gapMs: 0,
    retryMs: 0,
    request: fakeAlgolia(
      [
        { objectID: "11", created_at_i: 10, story_id: 1, parent_id: 1, comment_text: "top" },
        { objectID: "12", created_at_i: 20, story_id: 1, parent_id: 11, comment_text: "reply" },
      ],
      [],
    ),
  });

  const comments = [];
  for await (const page of client.comments({ after: 0, before: 100 })) comments.push(...page);

  expect(comments).toEqual([
    { id: "11", post_id: "1", parent_id: null, author: null, body: "top", created_utc: 10, score: null },
    { id: "12", post_id: "1", parent_id: "11", author: null, body: "reply", created_utc: 20, score: null },
  ]);
});

test("hn posts by id: asks for stories and polls with those ids only", async () => {
  const calls: URL[] = [];
  const client = new HnClient({ gapMs: 0, retryMs: 0, request: fakeAlgolia([story(7, 10)], calls) });

  await client.postsByIds(["7", "8"]);

  expect(calls[0]!.searchParams.get("tags")).toBe("(story,poll),(story_7,story_8)");
});

test("html: paragraphs, entities, emphasis and code become plain text", () => {
  expect(htmlToText("It&#x27;s <i>fine</i><p>Next &quot;one&quot; &lt;3")).toBe(
    'It\'s *fine*\n\nNext "one" <3',
  );
  expect(htmlToText("See:<p><pre><code>  a &lt; b\n</code></pre>Done")).toBe(
    "See:\n\n```\n  a < b\n```\n\nDone",
  );
});

test("html: a link HN shortened is the URL; a link with its own words keeps both", () => {
  expect(
    htmlToText(
      '<a href="https:&#x2F;&#x2F;example.com&#x2F;a&#x2F;long&#x2F;path" rel="nofollow">https:&#x2F;&#x2F;example.com&#x2F;a&#x2F;lo...</a>',
    ),
  ).toBe("https://example.com/a/long/path");
  expect(htmlToText('<a href="https://example.com">the docs</a>')).toBe("[the docs](https://example.com)");
});
