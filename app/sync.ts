// `node app/sync.ts` (or `pnpm start`). Syncs every source into one archive, one after the
// other; a source that fails is reported and the others still run.
//
//   --source hn          only this source (repeatable): localllama, hn
//   --days 7             first run of a source: how far back to backfill
//   --refresh-hours 36   every run: re-read recent history so scores settle (0 disables)
//   --db PATH            where the archive lives (default: digest.db in the data folder, src/place.ts)
//   --quiet              only the final report
//   --progress           also each page read, as a line "progress {json}" on stdout (`pnpm serve` shows it)
//   --help
//
// A first week takes a few minutes per source (r/LocalLLaMA ~650 posts and ~18k comments; Hacker News
// ~5,500 stories and ~70k comments); later runs read the new items plus the last 36 h.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ArcticClient } from "../src/arctic.ts";
import { openDb, totals } from "../src/db.ts";
import { HnClient } from "../src/hn.ts";
import { dataPaths } from "../src/place.ts";
import type { Source } from "../src/source.ts";
import { sync } from "../src/sync.ts";

const SOURCES: Record<string, (log: (line: string) => void) => Source> = {
  localllama: (log) => new ArcticClient({ log }),
  hn: (log) => new HnClient({ log }),
};

const defaults = {
  sources: [] as string[],
  days: 7,
  refreshHours: 36,
  db: dataPaths().db,
  quiet: false,
  progress: false,
};

const options = parseArgs(process.argv.slice(2));
mkdirSync(dirname(options.db), { recursive: true });
const db = openDb(options.db);
const log = (line: string) => {
  if (!options.quiet) console.error(line);
};

const number = new Intl.NumberFormat("en");
let failed = false;
console.log(`archive → ${options.db}`);
const names = options.sources.length > 0 ? options.sources : Object.keys(SOURCES);
for (const [index, name] of names.entries()) {
  const source = SOURCES[name]!(log);
  try {
    const report = await sync({
      db,
      source,
      days: options.days,
      refreshHours: options.refreshHours,
      log,
      // the phase: each source's posts, then its comments, in order
      progress: options.progress
        ? (step) =>
            console.log(
              `progress ${JSON.stringify({ ...step, phase: index * 2 + (step.kind === "posts" ? 0 : 1), phases: names.length * 2 })}`,
            )
        : undefined,
    });
    const stored = totals(db, source.name);
    console.log(source.label);
    console.log(
      `  posts     ${number.format(report.postsNew)} new, ${number.format(report.postsSeen)} read` +
        (report.postsFilled > 0 ? `, ${number.format(report.postsFilled)} backfilled` : "") +
        `  (${number.format(stored.posts)} stored)`,
    );
    console.log(
      `  comments  ${number.format(report.commentsNew)} new, ${number.format(report.commentsSeen)} read` +
        `  (${number.format(stored.comments)} stored)`,
    );
    console.log(`  took      ${formatDuration(report.seconds)}`);
  } catch (error) {
    // What was committed stays (the watermarks moved with it); the next run resumes from there.
    failed = true;
    console.log(`${source.label}\n  failed: ${(error as Error).message}`);
  }
}
if (failed) process.exitCode = 1;

function parseArgs(argv: string[]): typeof defaults {
  const parsed = { ...defaults, sources: [] as string[] };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === "--progress") {
      parsed.progress = true;
      continue;
    }
    if (arg === "--quiet") {
      parsed.quiet = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    }
    const [flag, inline] = arg.split("=", 2);
    if (flag === "--days" || flag === "--refresh-hours" || flag === "--db" || flag === "--source") {
      const value = inline ?? argv[++index];
      if (value === undefined) fail(`missing value for ${flag}`);
      if (flag === "--db") parsed.db = value;
      else if (flag === "--source") {
        if (!(value in SOURCES)) fail(`unknown source "${value}" (${Object.keys(SOURCES).join(", ")})`);
        if (!parsed.sources.includes(value)) parsed.sources.push(value);
      } else {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0) fail(`${flag} expects a number, got "${value}"`);
        if (flag === "--days") parsed.days = Math.max(1, n);
        else parsed.refreshHours = n;
      }
      continue;
    }
    fail(`unknown option ${flag}`);
  }
  return parsed;
}

function printHelp(): void {
  console.log(
    `usage: node app/sync.ts [--source ${Object.keys(SOURCES).join("|")}]… [--days 7] [--refresh-hours 36]\n` +
      `                        [--db PATH] [--quiet]`,
  );
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}
