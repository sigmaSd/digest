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
// Its output goes to the journal when the timer runs it: `journalctl --user -u digest-daily`. How it's going
// goes to data/daily-run.json too, for the app to show (src/daily-run.ts).

import { AGENTS } from "@sigmasd/acp-chat";
import { type DailyRun, runFile, writeRun } from "../src/daily-run.ts";
import { fullDays, listDays, partialDays } from "../src/days.ts";
import { openDb } from "../src/db.ts";
import type { Job } from "../src/jobs.ts";
import { makeDay } from "../src/make-day.ts";
import { keepCommand } from "../src/command-copy.ts";
import { APP_DIR, dataPaths } from "../src/place.ts";
import { runSync, syncDetail, type SyncProgress } from "../src/run-sync.ts";
import { SYNC } from "../src/site.ts";
import { writer, type Writer } from "../src/summarise.ts";

const paths = dataPaths();
const options = {
  days: 7,
  sync: true,
  db: paths.db,
  out: paths.digests,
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
      "usage: node app/daily.ts [--agent claude|codex|opencode|local] [--model NAME] [--effort LEVEL] [--days 7] [--no-sync]\n" +
        "                         [--db data/digest.db] [--out data/digests]",
    );
    process.exit(1);
  }
}

const { agent, model, effort } = writer(asked);
const started = Date.now();
// the jobs as the app's server has them (src/jobs.ts), written as they move, a few times a second at most
keepCommand(); // this version's, when the app itself is seldom opened

const file = runFile(options.db);
const run: DailyRun = { pid: process.pid, started, at: started, jobs: [] };
let saved = 0;
const save = (now = false) => {
  if (!now && Date.now() - saved < 500) return;
  saved = run.at = Date.now();
  try {
    writeRun(file, run);
  } catch {
    // the app not hearing of it is no reason to stop
  }
};
const add = (date: string): Job => {
  const job: Job = { date, state: "queued", sources: {}, asked: Date.now() };
  run.jobs.push(job);
  return job;
};
const begin = (job: Job) => {
  job.state = "running";
  job.started = Date.now();
};
const end = (job: Job, state: "done" | "failed", error?: string) => {
  job.state = state;
  job.finished = Date.now();
  if (error) job.error = error;
};

let failures = 0;
try {
  if (options.sync) {
    console.log("Syncing the archive…");
    const job = add(SYNC);
    begin(job);
    const report = (state: "syncing" | "done", step?: SyncProgress) => {
      job.sources.sync = {
        label: "Sync",
        state,
        seconds: Math.round((Date.now() - job.started!) / 1000),
        chars: 0,
        ...(step ? syncDetail(step) : {}),
      };
    };
    report("syncing");
    save(true);
    try {
      await runSync(options.db, undefined, (step) => {
        report("syncing", step);
        save();
      });
    } catch (error) {
      end(job, "failed", (error as Error).message);
      throw error;
    }
    report("done");
    end(job, "done");
    save(true);
  }

  const db = openDb(options.db);
  const local = (date: Date) =>
    [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map((n) => String(n).padStart(2, "0"))
      .join("-");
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
  const queued = missing.map(add);
  save(true);
  for (const job of queued) {
    const date = job.date;
    console.log(`Making ${date}…`);
    begin(job);
    save(true);
    try {
      await makeDay({
        date,
        agent,
        model,
        effort,
        db,
        out: options.out,
        root: APP_DIR,
        progress: (source, progress) => {
          job.sources[source] = progress;
          save(progress.state === "done" || progress.state === "failed");
          if (progress.state === "done")
            console.log(`  ${progress.label}: done in ${progress.seconds}s by ${progress.by}`);
          if (progress.state === "failed") console.log(`  ${progress.label}: ${progress.error}`);
        },
      });
    } catch (error) {
      console.log(`  ${(error as Error).message}`);
      end(job, "failed", (error as Error).message);
      failures++;
      continue;
    }
    // as the server judges it (src/jobs.ts): failed when every source did
    const sources = Object.values(job.sources).filter((source) => source.label !== "Sync");
    const failed = sources.filter((source) => source.state === "failed");
    if (failed.length > 0 && failed.length === sources.length) {
      end(job, "failed", failed.map((source) => `${source.label}: ${source.error}`).join("; "));
      failures++;
    } else end(job, "done");
  }
} finally {
  run.ended = Date.now();
  save(true);
}
console.log(`Done in ${Math.round((Date.now() - started) / 1000)}s.`);
process.exitCode = failures > 0 ? 1 : 0;
