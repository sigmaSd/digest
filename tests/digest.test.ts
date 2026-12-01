// The digest's promises: threads are chosen by arithmetic, the best comments are picked without scores
// where a site has none, the model's refs are checked, and the page takes every fact from the archive,
// escapes what it shows and masks profanity.

import { expect, test } from "vite-plus/test";
import { openDb, upsertComments, upsertPosts } from "../src/db.ts";
import {
  bestComments,
  candidates,
  clip,
  dayOf,
  packText,
  threadsOfDay,
  yesterday,
  type Thread,
} from "../src/pack.ts";
import { mask } from "../src/profanity.ts";
import { renderPage, type SourcePage } from "../src/render.ts";
import type { Comment, Post } from "../src/source.ts";
import { citedRefs, coveredThreads, parseSummary, splitCitations, unknownRefs } from "../src/summary.ts";

const day = dayOf("2026-11-30");

function post(id: string, score: number, overrides: Partial<Post> = {}): Post {
  return {
    id,
    created_utc: day.from + 3600,
    author: "poster",
    title: `post ${id}`,
    text: null,
    url: `https://example.com/${id}`,
    flair: null,
    score,
    num_comments: 0,
    ...overrides,
  };
}

function comment(
  id: string,
  postId: string,
  parent: string | null,
  overrides: Partial<Comment> = {},
): Comment {
  return {
    id,
    post_id: postId,
    parent_id: parent,
    author: `author-${id}`,
    body: `comment ${id}`,
    created_utc: day.from + 7200,
    score: null,
    ...overrides,
  };
}

test("day: local midnight to midnight, and yesterday is the day before", () => {
  expect(day.to - day.from).toBe(86_400);
  expect(new Date(day.from * 1000).getHours()).toBe(0);
  expect(yesterday(new Date(2026, 11, 1, 0, 30))).toBe("2026-11-30");
  expect(() => dayOf("30/11/2026")).toThrow();
});

test("ranking: points plus the comments in the archive, only that day, most active first", () => {
  const db = openDb(":memory:");
  upsertPosts(db, "hn", [post("a", 50), post("b", 10), post("old", 999, { created_utc: day.from - 10 })], 1);
  upsertComments(
    db,
    "hn",
    Array.from({ length: 60 }, (_, n) => comment(`c${n}`, "b", null)),
    1,
  );
  upsertPosts(db, "localllama", [post("a", 5000)], 1);

  const threads = threadsOfDay(db, "hn", day);

  expect(threads.map((thread) => [thread.ref, thread.activity])).toEqual([
    ["hn/b", 70],
    ["hn/a", 50],
  ]);
});

test("comments: without scores, the ones that drew the most replies come first, each with its best reply", () => {
  const thread = { source: "hn", id: "p" } as Thread;
  const comments = [
    comment("quiet", "p", null),
    comment("busy", "p", null),
    comment("r1", "p", "busy"),
    comment("r2", "p", "busy"),
    comment("r2a", "p", "r2"),
    comment("gone", "p", null, { body: "[deleted]" }),
  ];

  const picked = bestComments(thread, comments, 5);

  expect(picked.map((c) => [c.ref, c.replies])).toEqual([
    ["hn/p/busy", 3],
    ["hn/p/quiet", 0],
  ]);
  expect(picked[0]!.children.map((c) => c.id)).toEqual(["r2"]);
});

test("comments: with scores, score comes first; AutoModerator is skipped", () => {
  const thread = { source: "localllama", id: "p" } as Thread;
  const comments = [
    comment("low", "p", null, { score: 2 }),
    comment("high", "p", null, { score: 90 }),
    comment("bot", "p", null, { score: 500, author: "AutoModerator" }),
    comment("x", "p", "low", { score: 1 }),
  ];

  expect(bestComments(thread, comments, 5).map((c) => c.id)).toEqual(["high", "low"]);
});

test("pack: each thread and comment carries its ref; long text is cut at a word", () => {
  const db = openDb(":memory:");
  upsertPosts(db, "hn", [post("a", 50, { text: "word ".repeat(100) })], 1);
  upsertComments(db, "hn", [comment("c1", "a", null)], 1);
  const picked = candidates(db, threadsOfDay(db, "hn", day), { limit: 10 });

  const text = packText("Hacker News", day, picked, { limit: 10, postChars: 40 });

  expect(text).toContain("## [hn/a] post a");
  expect(text).toContain("50 points · 1 comments · by poster · links to https://example.com/a");
  expect(text).toContain("- [hn/a/c1] (author-c1): comment c1");
  expect(clip("one two three four", 9)).toBe("one two…");
});

test("summary: JSON is found inside a fence, refs are read from brackets", () => {
  const summary = parseSummary(
    'Here it is:\n```json\n{"highlights": ["Big [hn/1]."], "sections": [{"title": "T", "items": [{"headline": "H", "gist": "Said [hn/1/2].", "detail": "And [hn/9, hn/3].", "threads": ["hn/1"]}]}]}\n```',
  );

  expect(summary.highlights).toEqual(["Big [hn/1]."]);
  expect(citedRefs(summary.sections[0]!.items[0]!.detail)).toEqual(["hn/9", "hn/3"]);
  expect(unknownRefs(summary, new Set(["hn/1", "hn/1/2", "hn/3"]))).toEqual(["hn/9"]);
  expect([...coveredThreads(summary)].toSorted()).toEqual(["hn/1", "hn/3", "hn/9"]);
  expect(splitCitations("a [hn/1] b")).toEqual([{ text: "a " }, { refs: ["hn/1"] }, { text: " b" }]);
  expect(() => parseSummary("I couldn't do it")).toThrow(/no JSON/);
});

test("summary: the first format (lede, one text per item) still reads, split at its first sentence", () => {
  const summary = parseSummary(
    JSON.stringify({
      lede: "Big [hn/1].",
      sections: [
        {
          title: "T",
          items: [{ headline: "H", text: "First one [hn/1]. Then more [hn/1/2].", threads: [] }],
        },
      ],
    }),
  );

  expect(summary.highlights).toEqual(["Big [hn/1]."]);
  expect(summary.sections[0]!.items[0]).toMatchObject({
    gist: "First one [hn/1].",
    detail: "Then more [hn/1/2].",
  });
});

test("profanity: swear words are masked, names and ordinary words are not", () => {
  expect(mask("Holy shit, WTF is this bullshit")).toBe("Holy s***, W** is this b*******");
  expect(mask("Philip K. Dick in Scunthorpe, assessing a class")).toBe(
    "Philip K. Dick in Scunthorpe, assessing a class",
  );
});

test("page: facts come from the archive, citations link, unknown refs show, text is escaped and masked", () => {
  const db = openDb(":memory:");
  upsertPosts(db, "hn", [post("1", 120, { title: "A <b>shit</b> title" }), post("2", 3)], 1);
  upsertComments(db, "hn", [comment("11", "1", null, { body: "the key point" })], 1);
  const threads = threadsOfDay(db, "hn", day);
  const picked = candidates(db, threads, { limit: 1 });
  const summary = parseSummary(
    JSON.stringify({
      highlights: ["Big news [hn/1]."],
      sections: [
        {
          title: "Things",
          items: [
            {
              headline: "It",
              gist: "People **agree** [hn/1/11] <script> [hn/7].",
              detail: "",
              threads: ["hn/1"],
            },
          ],
        },
      ],
    }),
  );
  const source: SourcePage = {
    name: "hn",
    label: "Hacker News",
    threads,
    candidates: picked,
    summary,
    unknown: unknownRefs(summary, new Set(["hn/1", "hn/1/11"])),
    covered: coveredThreads(summary),
    agent: "claude -p",
    notes: [],
  };

  const html = renderPage({ date: day.date, generated: day.to, sources: [source] });

  expect(html).toContain("A &lt;b&gt;s***&lt;/b&gt; title");
  expect(html).not.toContain("shit");
  expect(html).toContain("120 points · 1 comments");
  expect(html).toContain('<ul class="highlights"><li>Big news');
  expect(html).toContain('href="https://news.ycombinator.com/item?id=11" title="author-11: the key point"');
  expect(html).toContain("<strong>agree</strong>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain('class="cite bad"');
  expect(html).toContain("Not in the digest: 1 posts");
  expect(html).toContain("post 2");

  // moving between days and the chat: the list of days, and Ask buttons the script shows only when served
  expect(html).toContain('<html lang="en" data-date="2026-11-30">');
  expect(html).toContain('<script src="../days.js"></script>');
  expect(html).toContain(
    '<button class="ask" type="button" data-context="They&#39;re asking about this item of the Hacker News digest for 2026-11-30: &quot;It&quot;.\nThe digest said: People **agree** [hn/1/11] &lt;script&gt; [hn/7].\nIts threads: hn/1." data-title="It" hidden>Ask</button>',
  );
  expect(html).toMatch(
    /<button class="ask-day" type="button" data-context="They&#39;re reading the digest for 2026-11-30 \(Monday 30 November\): Hacker News\.\n\nHacker News highlights:\n- Big news/,
  );
  expect(html).not.toContain('class="partial"');
  const partial = renderPage({
    date: day.date,
    generated: day.from + 16 * 3600 + 20 * 60,
    sources: [source],
    partial: true,
  });
  expect(partial).toContain('<p class="partial">So far: this digest covers Monday 30 November up to 16:20');
});
