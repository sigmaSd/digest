// `node app/daily.ts` (or `pnpm daily`): what the daily timer runs (tools/timer.ts installs it). Syncs the
// archive, then makes every day of the last week that's over, archived and has no digest yet, or only one
// made before it was over ("today so far"). Usually that's just yesterday; after days away, the missed ones.
//
//   --agent codex     who writes them (also $DIGEST_AGENT), --model, --effort: as in `pnpm digest`
//                     (default: Codex, gpt-6.2-sol, high)
//   --days 7          how far back to look for missing days
//   --no-sync         make the days from the archive as it is
//   --db data/digest.db, --out data/digests
//
// Its output goes to the journal when the timer runs it: `journalctl --user -u digest-daily`.

import { fileURLToPath } from "node:url";
import { AGENTS } from "acp-chat";
import { fullDays, listDays, partialDays } from "../src/days.ts";
import { openDb } from "../src/db.ts";
import { makeDay } from "../src/make-day.ts";
import { runSync } from "../src/run-sync.ts";
import { writer, type Writer } from "../src/summarise.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const options = {
  days: 7,
  sync: true,
  db: `${root}data/digest.db`,
  out: `${root}data/digests`,
};
const asked: Partial<Writer> = {};
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index++) {
  const [flag, inline] = argv[index]!.split("=", 2);
  if (flag === "--no-sync") {
    options.sync = false;
    continue;
  }
  const value = inline ?? argv[++index];
  if (flag === "--agent" && value && value in AGENTS) asked.agent = value;
  else if (flag === "--model" && value !== undefined) asked.model = value;
  else if (flag === "--effort" && value !== undefined) asked.effort = value;
  else if (flag === "--days" && Number(value) > 0) options.days = Number(value);
  else if (flag === "--db" && value) options.db = value;
  else if (flag === "--out" && value) options.out = value;
  else {
    console.error(
      "usage: node app/daily.ts [--agent claude|codex|opencode] [--model NAME] [--effort LEVEL] [--days 7] [--no-sync]\n" +
        "                         [--db data/digest.db] [--out data/digests]",
    );
    process.exit(1);
  }
}

const { agent, model, effort } = writer(asked);
const started = Date.now();
if (options.sync) {
  console.log("Syncing the archive…");
  await runSync(root, options.db);
}

const db = openDb(options.db);
const local = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
const now = new Date();
const today = local(now);
const since = local(new Date(now.getFullYear(), now.getMonth(), now.getDate() - options.days));
const counts = db
  .prepare(
    "SELECT date(created_utc, 'unixepoch', 'localtime') AS day, COUNT(*) AS posts FROM posts GROUP BY day",
  )
  .all() as { day: string; posts: number }[];
const made = listDays(options.out);
const partial = partialDays(options.out);
const missing = fullDays(counts).filter(
  (day) => day >= since && day < today && (!made.includes(day) || day in partial),
);

if (missing.length === 0) console.log("Every day of the last week has its digest.");
let failures = 0;
for (const date of missing) {
  console.log(`Making ${date}…`);
  const result = await makeDay({
    date,
    agent,
    model,
    effort,
    db,
    out: options.out,
    root,
    progress: (_source, progress) => {
      if (progress.state === "done")
        console.log(`  ${progress.label}: done in ${progress.seconds}s by ${progress.by}`);
      if (progress.state === "failed") console.log(`  ${progress.label}: ${progress.error}`);
    },
  });
  if (result.pages.every((page) => page.error)) failures++;
}
console.log(`Done in ${Math.round((Date.now() - started) / 1000)}s.`);
process.exitCode = failures > 0 ? 1 : 0;
