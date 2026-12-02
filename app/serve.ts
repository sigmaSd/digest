// `node app/serve.ts` (or `pnpm serve`): the digest in your browser, with the chat. A local server on
// 127.0.0.1 that serves the day pages (data/digests) and the chat's routes; each page then shows a "Chat"
// button and an "Ask" on each card, answered by Claude, Codex or opencode through acp-chat, with the same
// three read-only archive tools as the terminal chat, and saved as they go (data/chats). The calendar also offers the days the archive has
// but no digest yet: "Make" runs the digest for that day here, its progress shown on the page; today can be
// made so far (synced first, then marked partial on its page). The "Daily" button turns the morning run
// (src/timer.ts) on and off and says how its last one went. Who may use it: src/site.ts.
//
//   --port 8730
//   --agent codex          who makes missing days (also $DIGEST_AGENT), as in `pnpm digest`
//   --model gpt-6.2-sol    its model (also $DIGEST_MODEL)
//   --effort high          its effort (also $DIGEST_EFFORT)
//   --db data/digest.db
//   --out data/digests
//
// It prints the address to open once per browser (it carries a token, kept in data/serve-token so the
// address stays the same from one start to the next); after that, http://127.0.0.1:8730/ is enough.

import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AGENTS, chatServer, claude, codex, opencode } from "acp-chat";
import { chatSetup } from "../src/chat-setup.ts";
import { fullDays } from "../src/days.ts";
import { getMeta, openDb } from "../src/db.ts";
import { runSync, type SyncProgress } from "../src/run-sync.ts";
import { Jobs } from "../src/jobs.ts";
import { makeDay } from "../src/make-day.ts";
import { dayOf } from "../src/pack.ts";
import { writer, type Writer } from "../src/summarise.ts";
import { serve } from "../src/node-http.ts";
import { site, SYNC } from "../src/site.ts";
import { defaultPlace, installTimer, readUnits, removeTimer, timerNode, timerStatus } from "../src/timer.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const options = {
  port: 8730,
  db: `${root}data/digest.db`,
  out: `${root}data/digests`,
};
const asked: Partial<Writer> = {};
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index++) {
  const [flag, inline] = argv[index]!.split("=", 2);
  const value = inline ?? argv[++index];
  if (flag === "--port" && value) options.port = Number(value);
  else if (flag === "--agent" && value && value in AGENTS) asked.agent = value;
  else if (flag === "--model" && value) asked.model = value;
  else if (flag === "--effort" && value) asked.effort = value;
  else if (flag === "--db" && value) options.db = value;
  else if (flag === "--out" && value) options.out = value;
  else {
    console.error(
      "usage: node app/serve.ts [--port 8730] [--agent claude|codex|opencode] [--model NAME] [--effort LEVEL]\n" +
        "                         [--db data/digest.db] [--out data/digests]",
    );
    process.exit(1);
  }
}
const { agent, model, effort } = writer(asked);

const token = loadToken(`${root}data/serve-token`);
// The agents' working folder: empty, so there's nothing there for them to read.
const work = `${root}data/chat`;
mkdirSync(work, { recursive: true });

const chat = chatServer({
  agents: [claude({ root }), codex({ root }), opencode({ root })],
  cwd: work,
  setup: chatSetup(root, options.db),
  // every chat saved as it goes, to reopen and go on with (the History in the panel)
  store: `${root}data/chats`,
});

// Making missing days: the archive (read here for which days it has, and by each job), two days at a time.
const db = openDb(options.db);
// A job is a day to make, or "sync": the archive brought up to date, no AI (the page's Sync button).
const jobs = new Jobs(async (date, progress, signal) => {
  // A day not over yet, or only just over, needs the archive's latest first.
  if (date === SYNC || dayOf(date).to > Date.now() / 1000 - 6 * 3600) {
    const started = Date.now();
    const report = (state: "syncing" | "done", step?: SyncProgress) =>
      progress("sync", {
        label: "Sync",
        state,
        seconds: Math.round((Date.now() - started) / 1000),
        chars: 0,
        ...(step ? syncDetail(step) : {}),
      });
    report("syncing");
    // a step every page, a few a second: passed on at most twice a second
    let said = 0;
    await runSync(root, options.db, signal, (step) => {
      if (Date.now() - said < 500) return;
      said = Date.now();
      report("syncing", step);
    });
    report("done");
    archived.at = 0;
  }
  if (date === SYNC) return;
  await makeDay({ date, agent, model, effort, db, out: options.out, root, progress, signal });
});
let archived: { days: string[]; at: number } = { days: [], at: 0 };
const archivedDays = () => {
  // a minute is fresh enough: a sync adds a day once a day
  if (Date.now() - archived.at > 60_000) {
    const counts = db
      .prepare(
        "SELECT date(created_utc, 'unixepoch', 'localtime') AS day, COUNT(*) AS posts FROM posts GROUP BY day",
      )
      .all() as { day: string; posts: number }[];
    archived = { days: fullDays(counts), at: Date.now() };
  }
  return archived.days;
};
const by = [AGENTS[agent]!().label, model, effort && `effort ${effort}`].filter(Boolean).join(" · ");

const handler = site({
  folder: options.out,
  token,
  port: options.port,
  chat: (request) => chat.handle(request),
  jobs,
  archived: archivedDays,
  synced: () => {
    // the older of the sources' last syncs: the archive is as fresh as that
    const times = ["hn", "localllama"].map((source) => Number(getMeta(db, `${source}:synced_at`) ?? 0));
    return Math.min(...times) || null;
  },
  by,
  // the daily timer, set from the page: as `pnpm timer` would (who writes, pinned there before, stays)
  timer: (() => {
    const place = defaultPlace();
    return {
      status: () => timerStatus(place),
      set: async (on: boolean, at?: string) => {
        if (!on) await removeTimer(place);
        else {
          const asked = readUnits(place)?.asked ?? {};
          await installTimer(place, {
            root,
            node: timerNode(),
            path: process.env.PATH ?? "/usr/bin:/bin",
            at: at!,
            asked,
          });
        }
        return timerStatus(place);
      },
    };
  })(),
});

try {
  await serve(handler, "127.0.0.1", options.port);
} catch (error) {
  console.error(`Can't listen on 127.0.0.1:${options.port}: ${(error as Error).message} (another --port?)`);
  chat.close();
  process.exit(1);
}
console.log(`Digest: http://127.0.0.1:${options.port}/?token=${token}`);
console.log("(open it once per browser; Ctrl+C stops the server and the agents)");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    chat.close();
    process.exit(0);
  });
}

/** The token from the last start, or a new one (readable by you only). */
function loadToken(file: string): string {
  try {
    const saved = readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{32}$/.test(saved)) return saved;
  } catch {
    // first start
  }
  const fresh = randomBytes(16).toString("hex");
  writeFileSync(file, `${fresh}\n`, { mode: 0o600 });
  return fresh;
}

/** A sync step for the page: "Hacker News comments, up to 18:40 · 1,234 new", and how far overall. */
function syncDetail(step: SyncProgress): { detail: string; share: number } {
  const clock = new Date(step.through * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const when = new Date(step.through * 1000);
  const day =
    when.toDateString() === new Date().toDateString()
      ? ""
      : ` ${when.toLocaleDateString("en-GB", { weekday: "short" })}`;
  const span = Math.max(1, step.until - step.since);
  const within = Math.min(1, Math.max(0, (step.through - step.since) / span));
  return {
    detail: `${step.source} ${step.kind}, up to${day} ${clock} · ${step.fresh.toLocaleString("en")} new`,
    share: (step.phase + within) / step.phases,
  };
}
