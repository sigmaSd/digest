// The readers an agent gets (src/archive.ts), for the chat's tools and the command line: the archive is read
// only, a day's digest comes back with its threads' titles, and the days and the freshness are told plainly.

import { expect, test } from "vite-plus/test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { days, digest, openArchive, sql, status, thread } from "../src/archive.ts";
import { openDb, setMeta, upsertComments, upsertPosts } from "../src/db.ts";
import { dayOf } from "../src/pack.ts";

const folder = fileURLToPath(
  new URL(`../node_modules/.cache/digest-tests/archive-${process.env.VITEST_POOL_ID ?? 0}/`, import.meta.url),
);
rmSync(folder, { recursive: true, force: true });
mkdirSync(join(folder, "digests", "2026-12-08"), { recursive: true });
const file = join(folder, "digest.db");
const noon = dayOf("2026-12-08").from + 12 * 3600;
{
  const db = openDb(file);
  upsertPosts(
    db,
    "hn",
    [
      {
        id: "1",
        created_utc: noon,
        author: "a",
        title: "A proof",
        text: "",
        url: null,
        flair: null,
        score: 700,
        num_comments: 2,
      },
    ],
    noon,
  );
  upsertComments(
    db,
    "hn",
    [
      {
        id: "2",
        post_id: "1",
        parent_id: null,
        author: "b",
        body: "Impressive.",
        created_utc: noon + 60,
        score: null,
      },
    ],
    noon,
  );
  setMeta(db, "hn:posts_through", String(noon));
  setMeta(db, "hn:comments_through", String(noon + 60));
  db.close();
}
writeFileSync(
  join(folder, "digests", "2026-12-08", "hn.json"),
  JSON.stringify({
    agent: "Claude",
    summary: {
      highlights: ["A proof was claimed [hn/1]."],
      sections: [
        {
          title: "Math",
          items: [{ headline: "The proof", gist: "Claimed [hn/1].", detail: "", threads: ["hn/1"] }],
        },
      ],
    },
  }),
);
writeFileSync(join(folder, "digests", "2026-12-08", "index.html"), "<p>page</p>");

test("the archive is opened read-only: a query can't change it", () => {
  const db = openArchive(file);
  expect(() => sql(db, "DELETE FROM posts")).toThrow(/only SELECT/);
  expect(() => db.exec("DELETE FROM posts")).toThrow();
  expect(sql(db, "SELECT COUNT(*) AS n FROM posts")).toBe('{"n":1}');
});

test("a missing archive says to sync", () => {
  expect(() => openArchive(join(folder, "none.db"))).toThrow(/digest sync/);
});

test("a thread comes with its comments and their refs", () => {
  const text = thread(openArchive(file), "hn/1");
  expect(text).toContain("[hn/1] A proof");
  expect(text).toContain("[hn/1/2] b: Impressive.");
});

test("a day's digest: highlights, sections, and each thread's title and numbers from the archive", () => {
  const text = digest(openArchive(file), join(folder, "digests"), "2026-12-08");
  expect(text).toContain("# hn, 2026-12-08");
  expect(text).toContain("- A proof was claimed [hn/1].");
  expect(text).toContain("### The proof");
  expect(text).toContain("- [hn/1] A proof (700 points, 2 comments)");
  expect(digest(openArchive(file), join(folder, "digests"), "2026-12-07")).toMatch(/^No digest/);
  expect(() => digest(openArchive(file), join(folder, "digests"), "2026-12-08", "xx")).toThrow(/hn or/);
});

test("the days with a digest, and how fresh the archive is", () => {
  expect(days(openArchive(file), join(folder, "digests"))).toContain("- 2026-12-08");
  const fresh = status(openArchive(file), noon + 2 * 3600);
  expect(fresh).toMatch(/^hn: posts through .* \(2\.0 h ago\)/);
  expect(fresh).toContain("localllama: never synced");
});
