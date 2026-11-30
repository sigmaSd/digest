// Entry point: `node app/main.ts` (or `pnpm start`).
//
//   --days 7             first run: how far back to backfill
//   --refresh-hours 36   every run: re-read recent history so scores settle (0 disables)
//   --db data/reddit.db  where the archive lives
//   --quiet              only the final report
//   --help
//
// The first run takes a few minutes (a week is ~650 posts and ~18k comments, ~200 requests); later
// runs read the new items plus the last 36 h, so they take a minute or two.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ArcticClient } from "../src/arctic.ts";
import { openDb, totals } from "../src/db.ts";
import { sync } from "../src/sync.ts";

const defaults = {
  days: 7,
  refreshHours: 36,
  db: fileURLToPath(new URL("../data/reddit.db", import.meta.url)),
  quiet: false,
};

const options = parseArgs(process.argv.slice(2));
mkdirSync(dirname(options.db), { recursive: true });
const db = openDb(options.db);
const log = (line: string) => {
  if (!options.quiet) console.error(line);
};
const report = await sync({
  db,
  source: new ArcticClient({ log }),
  days: options.days,
  refreshHours: options.refreshHours,
  log,
});
const stored = totals(db);

const number = new Intl.NumberFormat("en");
console.log(`r/LocalLLaMA → ${options.db}`);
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

function parseArgs(argv: string[]): typeof defaults {
  const parsed = { ...defaults };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === "--quiet") {
      parsed.quiet = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    }
    const [flag, inline] = arg.split("=", 2);
    if (flag === "--days" || flag === "--refresh-hours" || flag === "--db") {
      const value = inline ?? argv[++index];
      if (value === undefined) fail(`missing value for ${flag}`);
      if (flag === "--db") parsed.db = value;
      else {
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
  console.log(`usage: node app/main.ts [--days 7] [--refresh-hours 36] [--db data/reddit.db] [--quiet]`);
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
