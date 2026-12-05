// `node app/digest.ts` (or `pnpm digest`): yesterday's digest as one HTML page, from the archive.
//
//   --date 2026-11-30      which local day (default: yesterday)
//   --source hn            only this source (repeatable): localllama, hn
//   --agent codex          who writes the summary: claude, codex, opencode or local, through ACP (also $DIGEST_AGENT)
//   --model gpt-6.2-sol    its model, in its own naming (also $DIGEST_MODEL)
//   --effort high          its effort (also $DIGEST_EFFORT); a wrong one lists the others
//                          Default: Codex, gpt-6.2-sol, high (src/summarise.ts); another agent: its own.
//   --prepare-only         write the prompts and stop (run any agent on them by hand, save its JSON as
//                          <source>.json next to them, then --render-only)
//   --render-only          don't run the model: render from the <source>.json already there
//   --db PATH              the archive (default: digest.db in the data folder, src/place.ts)
//   --out PATH             where each day's folder goes (default: digests/ in the data folder)
//
// Each day's folder holds, per source, the prompt the model got (<source>.prompt.md), its raw answer
// (<source>.answer.txt), the parsed summary (<source>.json), and the page: index.html. The folder above gets
// the list of days the pages move between (days.js) and an index.html that opens the latest one.
//
// Sync first (`pnpm start`): the digest reads only the archive.

import { AGENTS } from "@sigmasd/acp-chat";
import { openDb } from "../src/db.ts";
import { makeDay, SOURCES } from "../src/make-day.ts";
import { yesterday } from "../src/pack.ts";
import { APP_DIR, dataPaths } from "../src/place.ts";
import { writer, type Writer } from "../src/summarise.ts";

const paths = dataPaths();
const options = parseArgs(process.argv.slice(2));

const said = new Map<string, string>();
const made = await makeDay({
  ...options,
  db: openDb(options.db),
  root: APP_DIR,
  progress: (_source, progress) => {
    // one line when a source moves on (not for every bit written)
    if (said.get(progress.label) === progress.state) return;
    said.set(progress.label, progress.state);
    const line = {
      waiting: "waiting",
      syncing: "syncing…",
      stopped: "stopped",
      thinking: `to ${options.agent}…`,
      writing: `writing (${progress.seconds}s)…`,
      done: `done in ${progress.seconds}s by ${progress.by}`,
      failed: progress.error,
    }[progress.state];
    console.error(`${progress.label}: ${line}`);
  },
});
for (const prompt of options.prepareOnly ? made.prompts : []) console.log(prompt);
if (made.file) console.log(made.file);

function parseArgs(argv: string[]) {
  const parsed = {
    date: yesterday(),
    sources: [] as string[],
    prepareOnly: false,
    renderOnly: false,
    db: paths.db,
    out: paths.digests,
  };
  const asked: Partial<Writer> = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === "--help" || arg === "-h") {
      console.log(
        `usage: node app/digest.ts [--date YYYY-MM-DD] [--source ${Object.keys(SOURCES).join("|")}]… [--agent claude|codex|opencode|local]\n` +
          `                          [--model NAME] [--effort LEVEL]\n` +
          `                          [--prepare-only | --render-only] [--db data/digest.db] [--out data/digests]`,
      );
      process.exit(0);
    }
    if (arg === "--prepare-only") parsed.prepareOnly = true;
    else if (arg === "--render-only") parsed.renderOnly = true;
    else {
      const [flag, inline] = arg.split("=", 2);
      if (!["--date", "--source", "--agent", "--model", "--effort", "--db", "--out"].includes(flag!)) {
        fail(`unknown option ${flag}`);
      }
      const value = inline ?? argv[++index];
      if (value === undefined) fail(`missing value for ${flag}`);
      if (flag === "--date") parsed.date = value;
      else if (flag === "--agent") asked.agent = value;
      else if (flag === "--model") asked.model = value;
      else if (flag === "--effort") asked.effort = value;
      else if (flag === "--db") parsed.db = value;
      else if (flag === "--out") parsed.out = value;
      else {
        if (!(value in SOURCES)) fail(`unknown source "${value}" (${Object.keys(SOURCES).join(", ")})`);
        if (!parsed.sources.includes(value)) parsed.sources.push(value);
      }
    }
  }
  if (parsed.prepareOnly && parsed.renderOnly) fail("--prepare-only and --render-only don't go together");
  const chosen = writer(asked);
  if (!(chosen.agent in AGENTS)) fail(`unknown agent "${chosen.agent}" (${Object.keys(AGENTS).join(", ")})`);
  return { ...parsed, ...chosen };
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
