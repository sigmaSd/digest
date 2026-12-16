// What the local server (app/serve.ts) answers: the day pages, the list of days, making a missing day with
// its progress (src/jobs.ts), and the chat's routes (acp-chat's chatServer):
//
//   GET  /api/days     {made, archived, partial, today, by, version, jobs}: the days with a page, the earlier days the
//                      archive has that could be made (or made whole: partial ones), when each partial day
//                      was made, today, who would write them, the jobs
//   POST /api/make     {date} → the job (202): make that day, or today so far (the server syncs first)
//   POST /api/sync     the archive brought up to date, no AI: a job like a day's, named "sync"
//   POST /api/stop     {date}: stop making that day, or the sync (waiting or under way); it stays as it was
//   GET  /api/events   the jobs, as server-sent events, each time one moves on
//   GET  /api/timer    the daily timer (src/timer.ts): on or not, when, its last run and the next
//   POST /api/timer    {on: true, at: "07:00"} turns it on (or moves it), {on: false} off → the timer
//   GET  /api/update   the desktop app's new version (src/update.ts): {version, ready}, or null
//   POST /api/update   restart into it (ready), or open its download page
//   GET  /update.js    the pages' bar for it, added to each page served (the desktop app only)
//   GET  /api/devices  "Open from your other devices" (src/devices.ts): {on, url, qr, error}
//   POST /api/devices  {on: true|false} → the same
//   GET  /devices.js   its button, added to each page the window shows
//
// The chat and the jobs drive your own agents on your subscriptions, so only you get in:
//
// - Only this machine: the server listens on 127.0.0.1, and a request must name it (Host 127.0.0.1:<port>
//   or localhost:<port>), so a web page can't reach it through a domain pointed at 127.0.0.1.
// - Only your browser: the address the server prints carries a token; opening it sets a cookie (HttpOnly,
//   SameSite=Strict) that every later request needs. Other sites' pages never send it.
// - Only this page's own posts: a POST must come from the same origin (and the chat routes want JSON).
//
// From the user's other devices (src/devices.ts), the tailnet listener has already let in only their own
// devices, by the right name, writes from its own pages: the handler is told so (`from`) and needs no token,
// nor takes one. What stays the desktop's is refused there: the daily timer, updates, the setting itself.

import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { daysScript, landingPage, listDays, partialDays } from "./days.ts";
import type { Jobs } from "./jobs.ts";
import { renderWelcome } from "./render.ts";
import { TIME, type TimerStatus } from "./timer.ts";
import { DEVICES_SCRIPT, type DevicesState, withDevices, withPhoneLayout } from "./devices.ts";
import { UPDATE_SCRIPT, type Update, withUpdates } from "./update.ts";

export type SiteOptions = {
  /** data/digests: a folder per day. */
  folder: string;
  token: string;
  /** The port it listens on (a function: known only once listening, on a free port). */
  port: number | (() => number);
  /** The chat's routes: null when the request isn't one of them. */
  chat: (request: Request) => Promise<Response | null>;
  /** Making missing days; without it, there's no /api/make. */
  jobs?: Jobs;
  /** The days the archive has posts for (YYYY-MM-DD). */
  archived?: () => string[];
  /** Who makes them, for the page: "Claude · sonnet · effort low". */
  by?: string;
  /** Today, local (tests set it). */
  today?: () => string;
  /** When the archive was last synced (epoch seconds), null if never. */
  synced?: () => number | null;
  /** The app's version (the desktop app), shown next to its name. */
  version?: string;
  /** The daily timer (src/timer.ts); without it, there's no /api/timer. */
  timer?: {
    status: () => Promise<TimerStatus>;
    /** On at `at` (HH:MM), or off. */
    set: (on: boolean, at?: string) => Promise<TimerStatus>;
  };
  /** The desktop app's new version (src/update.ts); without it, no /api/update and no bar on the pages. */
  update?: {
    /** The newer version found, if any. */
    current: () => Update | null;
    /** Restart into it, or open its download page (the user clicked the bar's button). */
    take: () => void;
  };
  /** "Open from your other devices" (src/devices.ts); without it, no /api/devices. */
  devices?: {
    state: () => DevicesState;
    set: (on: boolean) => Promise<DevicesState>;
  };
};

/** A request from another of the user's devices, over the tailnet listener: which. */
export type From = { device: string };

/** What another of the user's devices is refused: the timer, the setting that let it in (updates: their POST). */
const DESKTOP_ONLY = ["/api/timer", "/api/devices", "/devices.js", "/update.js"];

/** The sync job's name among the days' (POST /api/sync). */
export const SYNC = "sync";

const COOKIE = "digest-token";

const HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  // The pages carry their own script and styles inline; nothing loads from elsewhere and nothing frames them.
  "content-security-policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
};

export function site(options: SiteOptions): (request: Request, from?: From) => Promise<Response> {
  const port = typeof options.port === "function" ? options.port : () => options.port as number;
  const expected = Buffer.from(options.token);

  return async (request, from) => {
    const url = new URL(request.url);
    const host = request.headers.get("host") ?? "";
    if (from) return served(request, url, from);
    if (host !== `127.0.0.1:${port()}` && host !== `localhost:${port()}`)
      return text(403, "This server only answers on its own address.");

    const given = url.searchParams.get("token");
    if (given !== null) {
      if (!same(given))
        return text(403, "That token isn't this server's: use the address `pnpm serve` printed.");
      url.searchParams.delete("token");
      return new Response(null, {
        status: 303,
        headers: {
          location: url.pathname + url.search,
          "set-cookie": `${COOKIE}=${options.token}; Path=/; HttpOnly; SameSite=Strict`,
        },
      });
    }
    if (!same(cookie(request, COOKIE) ?? "")) {
      return text(403, "Open the address `pnpm serve` printed (it ends with ?token=…) to use this browser.");
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      const origin = request.headers.get("origin");
      if (origin !== null && origin !== `http://${host}`) return text(403, "Not from this page.");
    }
    return served(request, url);
  };

  /** What the window, or another of the user's devices (`from`), is answered once let in. */
  async function served(request: Request, url: URL, from?: From): Promise<Response> {
    const path = url.pathname;
    if (from) {
      if (url.searchParams.has("token")) {
        // never needed here, and never taken: the address without it
        url.searchParams.delete("token");
        return redirect(url.pathname + url.search);
      }
      if (DESKTOP_ONLY.includes(path) || (path === "/api/update" && request.method !== "GET"))
        return text(403, `That's for the window on the computer itself, not ${from.device}.`);
    }
    const chat = await options.chat(request);
    if (chat) return chat;
    if (path.startsWith("/api/")) return api(request, path);
    if (request.method !== "GET" && request.method !== "HEAD") return text(405, "Only GET here.");

    const days = listDays(options.folder);
    if (path === "/devices.js" && options.devices && !from) {
      return new Response(DEVICES_SCRIPT, {
        headers: {
          ...HEADERS,
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-cache",
        },
      });
    }
    if (path === "/update.js" && options.update && !from) {
      return new Response(UPDATE_SCRIPT, {
        headers: {
          ...HEADERS,
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-cache",
        },
      });
    }
    // a day's page as saved, with the update bar when the desktop app has one to show and the devices button,
    // in the window only
    const shown = (saved: string) => {
      const html = withPhoneLayout(saved);
      if (from) return page(html);
      const updated = options.update ? withUpdates(html) : html;
      return page(options.devices ? withDevices(updated) : updated);
    };
    // before any digest: where to start (making days here), or how (without)
    const first = () =>
      options.jobs ? shown(renderWelcome((options.today ?? localToday)())) : page(landingPage(days));
    if (path === "/") {
      const latest = days.at(-1);
      return latest ? redirect(`/${latest}/index.html`) : first();
    }
    if (path === "/index.html") return days.length ? page(landingPage(days)) : first();
    if (path === "/days.js") {
      return new Response(daysScript(days, partialDays(options.folder)), {
        headers: {
          ...HEADERS,
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-cache",
        },
      });
    }
    const day = /^\/(\d{4}-\d{2}-\d{2})\/(index\.html)?$/.exec(path);
    if (day) {
      if (!day[2]) return redirect(`/${day[1]}/index.html`);
      const file = join(options.folder, day[1]!, "index.html");
      if (existsSync(file)) return shown(readFileSync(file, "utf8"));
      return text(404, `No digest for ${day[1]}: make it with \`pnpm digest -- --date ${day[1]}\`.`);
    }
    return text(404, "Nothing here.");
  }

  async function api(request: Request, path: string): Promise<Response> {
    const today = (options.today ?? localToday)();
    const made = listDays(options.folder);
    const partial = partialDays(options.folder);
    // A day can be made once it's over, if the archive has it, and made whole if it was made partial.
    const makeable = () =>
      (options.archived?.() ?? []).filter((day) => day < today && (!made.includes(day) || day in partial));
    if (path === "/api/days" && request.method === "GET") {
      return Response.json(
        {
          made,
          archived: makeable(),
          partial,
          today,
          synced: options.synced?.() ?? null,
          by: options.by ?? "",
          version: options.version ?? null,
          jobs: options.jobs?.list() ?? [],
        },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (path === "/api/make" && request.method === "POST") {
      if (!options.jobs) return text(404, "Making days isn't on here.");
      if (!(request.headers.get("content-type") ?? "").startsWith("application/json"))
        return text(415, "Send JSON.");
      let date = "";
      try {
        const asked = ((await request.json()) as { date?: unknown }).date;
        if (typeof asked === "string") date = asked;
      } catch {
        // not JSON: refused below
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return text(400, 'Which day? {"date": "YYYY-MM-DD"}');
      if (date > today) return text(400, `${date} hasn't come yet.`);
      // today: made so far
      if (date < today && !made.includes(date) && !makeable().includes(date)) {
        return text(400, `The archive has nothing for ${date}.`);
      }
      return Response.json(options.jobs.make(date), { status: 202 });
    }
    if (path === "/api/sync" && request.method === "POST") {
      if (!options.jobs) return text(404, "Making days isn't on here.");
      return Response.json(options.jobs.make(SYNC), { status: 202 });
    }
    if (path === "/api/stop" && request.method === "POST") {
      if (!options.jobs) return text(404, "Making days isn't on here.");
      if (!(request.headers.get("content-type") ?? "").startsWith("application/json"))
        return text(415, "Send JSON.");
      let date = "";
      try {
        const asked = ((await request.json()) as { date?: unknown }).date;
        if (typeof asked === "string") date = asked;
      } catch {
        // not JSON: nothing to stop
      }
      return options.jobs.stop(date)
        ? new Response(null, { status: 204 })
        : text(404, `Nothing being made for ${date}.`);
    }
    if (path === "/api/timer") {
      const timer = options.timer;
      if (!timer) return text(404, "The daily timer isn't on offer here.");
      const fresh = { headers: { "cache-control": "no-store" } };
      try {
        if (request.method === "GET") return Response.json(await timer.status(), fresh);
        if (request.method !== "POST") return text(405, "GET or POST.");
        if (!(request.headers.get("content-type") ?? "").startsWith("application/json"))
          return text(415, "Send JSON.");
        let asked: { on?: unknown; at?: unknown } = {};
        try {
          asked = (await request.json()) as typeof asked;
        } catch {
          // not JSON: refused below
        }
        if (asked.on === false) return Response.json(await timer.set(false), fresh);
        if (asked.on !== true || typeof asked.at !== "string" || !TIME.test(asked.at))
          return text(400, 'On at what time? {"on": true, "at": "07:00"}, or {"on": false}');
        return Response.json(await timer.set(true, asked.at), fresh);
      } catch (error) {
        return text(500, `systemd said: ${(error as Error).message}`);
      }
    }
    if (path === "/api/update") {
      const update = options.update;
      if (!update) return text(404, "Updates are the desktop app's.");
      if (request.method === "GET")
        return Response.json(update.current(), { headers: { "cache-control": "no-store" } });
      if (request.method !== "POST") return text(405, "GET or POST.");
      if (!update.current()) return text(409, "No new version to take.");
      update.take();
      return new Response(null, { status: 204 });
    }
    if (path === "/api/devices") {
      const devices = options.devices;
      if (!devices) return text(404, "Not offered here.");
      const fresh = { headers: { "cache-control": "no-store" } };
      if (request.method === "GET") return Response.json(devices.state(), fresh);
      if (request.method !== "POST") return text(405, "GET or POST.");
      if (!(request.headers.get("content-type") ?? "").startsWith("application/json"))
        return text(415, "Send JSON.");
      let on: unknown;
      try {
        on = ((await request.json()) as { on?: unknown }).on;
      } catch {
        // not JSON: refused below
      }
      if (typeof on !== "boolean") return text(400, '{"on": true} or {"on": false}');
      return Response.json(await devices.set(on), fresh);
    }
    if (path === "/api/events" && request.method === "GET") {
      const jobs = options.jobs;
      if (!jobs) return text(404, "Making days isn't on here.");
      const encoder = new TextEncoder();
      let stop = () => {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (list: unknown) => {
            try {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ jobs: list })}\n\n`));
            } catch {
              stop(); // the page went away
            }
          };
          send(jobs.list());
          stop = jobs.watch(send);
        },
        cancel() {
          stop();
        },
      });
      return new Response(stream, {
        headers: { ...HEADERS, "content-type": "text/event-stream", "cache-control": "no-store" },
      });
    }
    return text(404, "Nothing here.");
  }

  function same(token: string): boolean {
    const candidate = Buffer.from(token);
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  }
}

export function localToday(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
}

function cookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return null;
}

function page(html: string): Response {
  return new Response(html, {
    headers: { ...HEADERS, "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
  });
}

function text(status: number, message: string): Response {
  return new Response(`${message}\n`, {
    status,
    headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" },
  });
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}
