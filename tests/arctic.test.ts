// The client's paging and retry behaviour, against a fake archive: the real one is only exercised by a
// run (and its answers change every minute).

import { expect, test } from "vite-plus/test";
import { ArcticClient, type JsonRequest } from "../src/arctic.ts";

function fake(pages: Record<string, unknown[]>, calls: URL[]): JsonRequest {
  return (url) => {
    calls.push(url);
    return Promise.resolve({ data: pages[url.searchParams.get("after") ?? ""] ?? [] });
  };
}

test("posts: pages walk forward and stop at the first empty answer", async () => {
  const calls: URL[] = [];
  const client = new ArcticClient({
    gapMs: 0,
    retryMs: 0,
    request: fake(
      {
        "100": [
          { id: "a", created_utc: 110 },
          { id: "b", created_utc: 120 },
        ],
        "120": [{ id: "c", created_utc: 130 }],
      },
      calls,
    ),
  });

  const ids: string[] = [];
  for await (const page of client.posts({ after: 100, before: 200 })) ids.push(...page.map((post) => post.id));

  expect(ids).toEqual(["a", "b", "c"]);
  expect(calls.map((url) => url.searchParams.get("after"))).toEqual(["100", "120", "130"]);
  expect(calls[0]!.searchParams.get("limit")).toBe("100");
  expect(calls[0]!.searchParams.get("sort")).toBe("asc");
});

test("posts: a page ending on the cursor moves past it instead of replaying it", async () => {
  const calls: URL[] = [];
  const client = new ArcticClient({
    gapMs: 0,
    retryMs: 0,
    request: fake({ "100": [{ id: "a", created_utc: 100 }] }, calls),
  });

  const pages: string[][] = [];
  for await (const page of client.posts({ after: 100, before: 200 })) pages.push(page.map((post) => post.id));

  expect(pages).toEqual([["a"]]);
  expect(calls.map((url) => url.searchParams.get("after"))).toEqual(["100", "101"]);
});

test("requests: an empty answer with an error is retried", async () => {
  const calls: URL[] = [];
  let attempt = 0;
  const client = new ArcticClient({
    gapMs: 0,
    retryMs: 0,
    request: (url) => {
      calls.push(url);
      attempt += 1;
      if (attempt === 1) return Promise.resolve({ data: null, error: "Timeout. Maybe slow down a bit" });
      const after = Number(url.searchParams.get("after"));
      return Promise.resolve({ data: after < 5 ? [{ id: "c1", created_utc: 5 }] : [] });
    },
  });

  const pages: unknown[][] = [];
  for await (const page of client.comments({ after: 0, before: 10 })) pages.push(page);

  expect(pages).toHaveLength(1);
  expect(calls).toHaveLength(3);
});
