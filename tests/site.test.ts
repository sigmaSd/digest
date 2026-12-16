// The local server's rules (only this machine, only the browser that opened the token address, only the
// page's own posts) and what it serves: the latest day, a day's page, the list of days, the chat's routes.
// Pages are written to a throwaway folder, never data/.

import { fileURLToPath } from "node:url";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";
import { daysScript, fullDays, landingPage, listDays, unsyncedDays, writeDayIndex } from "../src/days.ts";
import { site } from "../src/site.ts";
import { withUpdates } from "../src/update.ts";
import { withPhoneLayout } from "../src/devices.ts";

const folder = join(
  fileURLToPath(new URL("..", import.meta.url)),
  `node_modules/.cache/digest-tests/site-${process.env.VITEST_POOL_ID ?? "0"}`,
);
rmSync(folder, { recursive: true, force: true });
for (const day of ["2026-11-29", "2026-11-30"]) {
  mkdirSync(join(folder, day), { recursive: true });
  writeFileSync(join(folder, day, "index.html"), `<p>page ${day}</p>`);
}
mkdirSync(join(folder, "2026-11-28")); // started, never finished: no page
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const token = "0123456789abcdef0123456789abcdef";
const chatCalls: string[] = [];
const handle = site({
  folder,
  token,
  port: 8730,
  chat: async (request) => {
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/chat/")) return null;
    chatCalls.push(`${request.method} ${path}`);
    return Response.json({ ok: true });
  },
});

function get(path: string, headers: Record<string, string> = {}, method = "GET"): Promise<Response> {
  return handle(
    new Request(`http://127.0.0.1:8730${path}`, {
      method,
      headers: { host: "127.0.0.1:8730", cookie: `digest-token=${token}`, ...headers },
    }),
  );
}

test("days: only folders with a page count, oldest first, as the pages' script and the landing page", () => {
  expect(listDays(folder)).toEqual(["2026-11-29", "2026-11-30"]);
  expect(listDays(join(folder, "nowhere"))).toEqual([]);
  expect(daysScript(["2026-11-29"], { "2026-11-29": 1796040000 })).toBe(
    'window.DIGEST_DAYS = ["2026-11-29"];\nwindow.DIGEST_PARTIAL = {"2026-11-29":1796040000};\n',
  );
  expect(landingPage(["2026-11-29", "2026-11-30"])).toContain('location.replace("2026-11-30/index.html"');
  expect(landingPage([])).toContain("No digest yet");
  writeDayIndex(folder);
});

test("site: the token address sets the cookie and drops the token from the address", async () => {
  const response = await get("/2026-11-30/index.html?token=" + token, { cookie: "" });
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/2026-11-30/index.html");
  expect(response.headers.get("set-cookie")).toBe(`digest-token=${token}; Path=/; HttpOnly; SameSite=Strict`);
  expect((await get("/?token=wrong", { cookie: "" })).status).toBe(403);
});

test("site: no cookie, another host name or another site's post gets nothing", async () => {
  expect((await get("/", { cookie: "" })).status).toBe(403);
  expect((await get("/", { cookie: "digest-token=nope" })).status).toBe(403);
  // a domain pointed at 127.0.0.1 (DNS rebinding) names itself in Host
  expect((await get("/", { host: "evil.example:8730" })).status).toBe(403);
  const post = await get("/chat/sessions", { origin: "https://evil.example" }, "POST");
  expect(post.status).toBe(403);
  expect(chatCalls).toEqual([]);
});

test("site: the latest day, a day's page, the list of days and the chat's routes", async () => {
  const root = await get("/");
  expect(root.status).toBe(302);
  expect(root.headers.get("location")).toBe("/2026-11-30/index.html");
  const page = await get("/2026-11-29/index.html");
  expect(await page.text()).toBe(withPhoneLayout("<p>page 2026-11-29</p>"));
  expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect((await get("/2026-11-29/")).headers.get("location")).toBe("/2026-11-29/index.html");
  expect((await get("/2026-11-28/index.html")).status).toBe(404);
  expect(await (await get("/days.js")).text()).toBe(
    'window.DIGEST_DAYS = ["2026-11-29","2026-11-30"];\nwindow.DIGEST_PARTIAL = {};\n',
  );
  expect((await get("/../../etc/passwd")).status).toBe(404);
  expect((await get("/2026-11-29/hn.json")).status).toBe(404);

  const chat = await get("/chat/sessions", { origin: "http://127.0.0.1:8730" }, "POST");
  expect(await chat.json()).toEqual({ ok: true });
  expect(chatCalls).toEqual(["POST /chat/sessions"]);
});

test("site: the days that could be made, making one, and its progress as events", async () => {
  const { Jobs } = await import("../src/jobs.ts");
  const asked: string[] = [];
  const jobs = new Jobs(async (date, report) => {
    asked.push(date);
    report("hn", { label: "Hacker News", state: "done", seconds: 1, chars: 10 });
  });
  const withJobs = site({
    folder,
    token,
    port: 8730,
    chat: async () => null,
    jobs,
    archived: () => ["2026-11-27", "2026-11-29", "2026-12-01"],
    by: "Claude · sonnet",
    today: () => "2026-12-01",
  });
  const call = (path: string, method = "GET", body?: unknown, type = "application/json") =>
    withJobs(
      new Request(`http://127.0.0.1:8730${path}`, {
        method,
        headers: { host: "127.0.0.1:8730", cookie: `digest-token=${token}`, "content-type": type },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );

  // made already, or not over yet: not offered
  expect(await (await call("/api/days")).json()).toEqual({
    made: ["2026-11-29", "2026-11-30"],
    archived: ["2026-11-27"],
    partial: {},
    today: "2026-12-01",
    synced: null,
    version: null,
    by: "Claude · sonnet",
    jobs: [],
  });
  expect((await call("/api/make", "POST", { date: "2026-12-02" })).status).toBe(400); // not come yet
  expect((await call("/api/make", "POST", { date: "2026-11-20" })).status).toBe(400);
  expect((await call("/api/make", "POST", { date: "2026-11-27" }, "text/plain")).status).toBe(415);

  const events = await call("/api/events");
  expect(events.headers.get("content-type")).toBe("text/event-stream");
  const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader.read()).value).toBe('data: {"jobs":[]}\n\n');

  const made = await call("/api/make", "POST", { date: "2026-11-27" });
  expect(made.status).toBe(202);
  expect(((await made.json()) as { date: string }).date).toBe("2026-11-27");
  let last = "";
  while (!last.includes('"state":"done"')) last = (await reader.read()).value ?? "";
  expect(last).toContain('"sources":{"hn":{"label":"Hacker News","state":"done"');
  await reader.cancel();
  expect(asked).toEqual(["2026-11-27"]);
});

test("days: only days with a real share of posts count as archived", () => {
  const counts = [
    { day: "2026-07-24", posts: 1 }, // an old story a comment pointed at
    { day: "2026-11-23", posts: 220 }, // the first sync started mid-day
    { day: "2026-11-25", posts: 1188 },
    { day: "2026-11-24", posts: 1281 },
    { day: "2026-11-28", posts: 792 },
  ];
  expect(fullDays(counts)).toEqual(["2026-11-24", "2026-11-25", "2026-11-28"]);
  expect(fullDays([])).toEqual([]);
});

test("days: the days since the last sync can be made, after one", () => {
  // synced on the 5th at 10:35: the 5th is only half in the archive, and today isn't over
  const synced = new Date(2026, 11, 5, 10, 35).getTime() / 1000;
  expect(unsyncedDays(synced, "2026-12-06")).toEqual(["2026-12-05"]);
  expect(unsyncedDays(synced, "2026-12-08")).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
  expect(unsyncedDays(synced, "2026-12-05")).toEqual([]);
  expect(unsyncedDays(null, "2026-12-06")).toEqual([]);
});

test("site: today can be made so far, and a partial day that's over can be made whole", async () => {
  const { Jobs } = await import("../src/jobs.ts");
  const asked: string[] = [];
  const jobs = new Jobs(async (date) => {
    asked.push(date);
  });
  // 2026-11-29 was made before it was over
  writeFileSync(join(folder, "2026-11-29", "partial.json"), '{"asOf":1796040000}\n');
  try {
    const handle = site({
      folder,
      token,
      port: 8730,
      chat: async () => null,
      jobs,
      archived: () => ["2026-11-29", "2026-11-30", "2026-12-01"],
      today: () => "2026-12-01",
    });
    const call = (path: string, body?: unknown) =>
      handle(
        new Request(`http://127.0.0.1:8730${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            host: "127.0.0.1:8730",
            cookie: `digest-token=${token}`,
            "content-type": "application/json",
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
    const days = (await (await call("/api/days")).json()) as {
      archived: string[];
      partial: Record<string, number>;
    };
    expect(days.archived).toEqual(["2026-11-29"]);
    expect(days.partial).toEqual({ "2026-11-29": 1796040000 });
    expect((await call("/api/make", { date: "2026-12-01" })).status).toBe(202);
    expect((await call("/api/make", { date: "2026-11-29" })).status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toEqual(["2026-12-01", "2026-11-29"]);
  } finally {
    rmSync(join(folder, "2026-11-29", "partial.json"));
  }
});

test("site: Sync brings the archive up to date as a job of its own, and can be stopped", async () => {
  const { Jobs } = await import("../src/jobs.ts");
  const asked: string[] = [];
  const jobs = new Jobs(
    (date, _report, signal) =>
      new Promise<void>((_done, fail) => {
        asked.push(date);
        signal.addEventListener("abort", () => fail(new Error("stopped")));
      }),
  );
  const handle = site({ folder, token, port: 8730, chat: async () => null, jobs, synced: () => 1796140000 });
  const call = (path: string, body?: unknown) =>
    handle(
      new Request(`http://127.0.0.1:8730${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          host: "127.0.0.1:8730",
          cookie: `digest-token=${token}`,
          "content-type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  expect(((await (await call("/api/days")).json()) as { synced: number }).synced).toBe(1796140000);
  const started = await call("/api/sync", {});
  expect(started.status).toBe(202);
  expect(((await started.json()) as { date: string }).date).toBe("sync");
  expect(asked).toEqual(["sync"]);
  expect((await call("/api/stop", { date: "sync" })).status).toBe(204);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(jobs.list()[0]!.state).toBe("stopped");
  expect((await call("/api/stop", { date: "sync" })).status).toBe(404);
});

test("site: the desktop app's new version, offered in a bar on every page it serves", async () => {
  // a browser tab (`pnpm serve`): no bar, no route
  expect((await get("/update.js")).status).toBe(404);
  expect((await get("/api/update")).status).toBe(404);

  let update: { version: string; ready: boolean } | null = null;
  const taken: string[] = [];
  const handle = site({
    folder,
    token,
    port: 8730,
    chat: async () => null,
    update: { current: () => update, take: () => taken.push(update!.version) },
  });
  const call = (path: string, method = "GET") =>
    handle(
      new Request(`http://127.0.0.1:8730${path}`, {
        method,
        headers: { host: "127.0.0.1:8730", cookie: `digest-token=${token}`, origin: "http://127.0.0.1:8730" },
      }),
    );
  // pages saved before the bar existed get it too
  expect(await (await call("/2026-11-29/index.html")).text()).toBe(
    withUpdates(withPhoneLayout("<p>page 2026-11-29</p>")),
  );
  const script = await call("/update.js");
  expect(script.headers.get("content-type")).toContain("javascript");
  expect(await script.text()).toContain("/api/update");
  expect(withUpdates("<body><p>a day</p></body>\n</html>")).toBe(
    '<body><p>a day</p><script src="/update.js"></script>\n</body>\n</html>',
  );

  expect(await (await call("/api/update")).json()).toBeNull();
  expect((await call("/api/update", "POST")).status).toBe(409);
  update = { version: "9.9.9", ready: true };
  expect(await (await call("/api/update")).json()).toEqual({ version: "9.9.9", ready: true });
  expect((await call("/api/update", "POST")).status).toBe(204);
  expect(taken).toEqual(["9.9.9"]);
});
