// `node app/digest.ts` (or `pnpm digest`): yesterday's digest as one HTML page, from the archive.
//
//   --date 2026-11-30      which local day (default: yesterday)
//   --source hn            only this source (repeatable): localllama, hn
//   --agent "claude -p"    the command that writes the summary (prompt on stdin, or `{file}` for its path);
//                          also $DIGEST_AGENT
//   --prepare-only         write the prompts and stop (run any agent on them by hand, save its JSON as
//                          <source>.json next to them, then --render-only)
//   --render-only          don't run the model: render from the <source>.json already there
//   --db data/digest.db    the archive
//   --out data/digests     where each day's folder goes
//
// Each day's folder holds, per source, the prompt the model got (<source>.prompt.md), its raw answer
// (<source>.answer.txt), the parsed summary (<source>.json), and the page: index.html.
//
// Sync first (`pnpm start`): the digest reads only the archive.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_AGENT, runAgent } from "../src/agent.ts";
import { openDb } from "../src/db.ts";
import {
  candidates,
  dayOf,
  packText,
  threadsOfDay,
  yesterday,
  type Day,
  type PackOptions,
} from "../src/pack.ts";
import { renderPage, type SourcePage } from "../src/render.ts";
import { coveredThreads, parseSummary, unknownRefs, type Summary } from "../src/summary.ts";

type SourceSetup = { label: string; pack: PackOptions; notes: string };

const SOURCES: Record<string, SourceSetup> = {
  hn: {
    label: "Hacker News",
    pack: { limit: 40 },
    notes:
      "Hacker News covers every topic: technology, science, business, policy, culture. Name the sections " +
      "for what this day was about. Comments on HN often matter more than the link: experts correcting the " +
      "article, people with first-hand experience.",
  },
  localllama: {
    label: "r/LocalLLaMA",
    pack: { limit: 30 },
    notes:
      "r/LocalLLaMA is about running language models on your own hardware: model releases and leaks, " +
      "quantisation, inference engines, hardware, benchmarks, techniques, and the community's debates. " +
      "Points of posts from the last hours of the day are still filling in (the archive gets them late), " +
      "so a late post with few points can still matter: judge by its comments too.",
  },
};

const root = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const options = parseArgs(process.argv.slice(2));
const day = dayOf(options.date);
const folder = join(options.out, day.date);
mkdirSync(folder, { recursive: true });
const db = openDb(options.db);
const template = readFileSync(root("prompts/digest.md"), "utf8");
const now = Math.floor(Date.now() / 1000);

const names = options.sources.length > 0 ? options.sources : Object.keys(SOURCES);
const pages = await Promise.all(names.map((name) => buildSource(name, SOURCES[name]!, day)));

if (!options.prepareOnly) {
  const file = join(folder, "index.html");
  writeFileSync(file, renderPage({ date: day.date, generated: now, sources: pages }));
  console.log(file);
}

async function buildSource(name: string, setup: SourceSetup, day: Day): Promise<SourcePage> {
  const threads = threadsOfDay(db, name, day);
  const picked = candidates(db, threads, setup.pack);
  const pack = packText(setup.label, day, picked, setup.pack);
  const prompt = template
    .replaceAll("{{label}}", setup.label)
    .replaceAll("{{date}}", day.date)
    .replaceAll("{{notes}}", setup.notes)
    .replace("{{pack}}", () => pack);
  const promptFile = join(folder, `${name}.prompt.md`);
  writeFileSync(promptFile, prompt);

  const known = new Set<string>();
  for (const candidate of picked) {
    known.add(candidate.ref);
    for (const comment of candidate.picked) {
      known.add(comment.ref);
      for (const reply of comment.children) known.add(reply.ref);
    }
  }

  const notes: string[] = [];
  if (name === "localllama") {
    const young = threads.filter((thread) => thread.created_utc > now - 36 * 3600).length;
    if (young > 0) {
      const which = young === threads.length ? "All of these posts are" : `${young} of these posts are`;
      notes.push(
        `${which} under 36 hours old: Arctic Shift is still filling in their points, so the order may shift after the next sync.`,
      );
    }
  }
  if (threads.length === 0)
    notes.push("The archive has nothing for this day: run the sync first (pnpm start).");

  const page: SourcePage = {
    name,
    label: setup.label,
    threads,
    candidates: picked,
    summary: null,
    unknown: [],
    covered: new Set(),
    agent: options.agent,
    notes,
  };
  if (options.prepareOnly) {
    console.log(promptFile);
    return page;
  }

  const summaryFile = join(folder, `${name}.json`);
  try {
    let summary: Summary;
    if (options.renderOnly) {
      if (!existsSync(summaryFile)) throw new Error(`no ${name}.json in ${folder}`);
      const saved = JSON.parse(readFileSync(summaryFile, "utf8")) as { agent?: string; summary?: Summary };
      summary = parseSummary(JSON.stringify(saved.summary ?? saved));
      page.agent = saved.agent ?? "an agent run by hand";
    } else if (threads.length === 0) {
      throw new Error("nothing to summarise");
    } else {
      console.error(`${setup.label}: ${picked.length} threads to ${options.agent}…`);
      const started = Date.now();
      const answer = await runAgent(options.agent, prompt, promptFile);
      writeFileSync(join(folder, `${name}.answer.txt`), answer);
      summary = parseSummary(answer);
      writeFileSync(summaryFile, JSON.stringify({ agent: options.agent, created: now, summary }, null, 2));
      console.error(`${setup.label}: done in ${Math.round((Date.now() - started) / 1000)}s`);
    }
    page.summary = summary;
    page.unknown = unknownRefs(summary, known);
    page.covered = coveredThreads(summary);
  } catch (error) {
    page.error = (error as Error).message;
    console.error(`${setup.label}: ${page.error}`);
  }
  return page;
}

function parseArgs(argv: string[]) {
  const parsed = {
    date: yesterday(),
    sources: [] as string[],
    agent: process.env.DIGEST_AGENT || DEFAULT_AGENT,
    prepareOnly: false,
    renderOnly: false,
    db: root("data/digest.db"),
    out: root("data/digests"),
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === "--help" || arg === "-h") {
      console.log(
        `usage: node app/digest.ts [--date YYYY-MM-DD] [--source ${Object.keys(SOURCES).join("|")}]… [--agent "claude -p"]\n` +
          `                          [--prepare-only | --render-only] [--db data/digest.db] [--out data/digests]`,
      );
      process.exit(0);
    }
    if (arg === "--prepare-only") parsed.prepareOnly = true;
    else if (arg === "--render-only") parsed.renderOnly = true;
    else {
      const [flag, inline] = arg.split("=", 2);
      if (!["--date", "--source", "--agent", "--db", "--out"].includes(flag!)) fail(`unknown option ${flag}`);
      const value = inline ?? argv[++index];
      if (value === undefined) fail(`missing value for ${flag}`);
      if (flag === "--date") parsed.date = value;
      else if (flag === "--agent") parsed.agent = value;
      else if (flag === "--db") parsed.db = value;
      else if (flag === "--out") parsed.out = value;
      else {
        if (!(value in SOURCES)) fail(`unknown source "${value}" (${Object.keys(SOURCES).join(", ")})`);
        if (!parsed.sources.includes(value)) parsed.sources.push(value);
      }
    }
  }
  if (parsed.prepareOnly && parsed.renderOnly) fail("--prepare-only and --render-only don't go together");
  return parsed;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
