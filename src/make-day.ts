// Making one day's digest: each source's threads picked and packed, summarised by an agent (src/summarise.ts),
// checked, and rendered into the day's page. A day that isn't over yet is made as far as the archive goes,
// marked partial (partial.json, and a note on the page). Stopped (`signal`), it writes nothing: the day
// stays as it was. The digest command (app/digest.ts) and the local server's jobs
// (app/serve.ts, src/jobs.ts) both call it; how it's going comes as progress per source.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeDayIndex } from "./days.ts";
import type { Db } from "./db.ts";
import { candidates, dayOf, packText, threadsOfDay, type Day, type PackOptions } from "./pack.ts";
import { renderPage, type SourcePage } from "./render.ts";
import { Stopped, summarise } from "./summarise.ts";
import { coveredThreads, parseSummary, unknownRefs, type Summary } from "./summary.ts";

type SourceSetup = { label: string; pack: PackOptions; notes: string };

export const SOURCES: Record<string, SourceSetup> = {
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

/** Where one source stands. */
export type SourceProgress = {
  label: string;
  state: "waiting" | "syncing" | "thinking" | "writing" | "done" | "failed" | "stopped";
  /** Since it started. */
  seconds: number;
  /** Of the answer, while it's written. */
  chars: number;
  by?: string;
  error?: string;
  /** What it's doing, in words ("Hacker News comments up to 18:40 · 1,234 new"). */
  detail?: string;
  /** How far, 0 to 1, when that's known (the sync). */
  share?: number;
};

export type MakeOptions = {
  date: string;
  /** Default: every source. */
  sources?: string[];
  agent: string;
  model?: string;
  effort?: string;
  db: Db;
  /** data/digests */
  out: string;
  /** digest's folder (the prompt template, the agents' adapters). */
  root: string;
  /** Write the prompts only. */
  prepareOnly?: boolean;
  /** Render from the summaries already there. */
  renderOnly?: boolean;
  /** Now, in epoch seconds (tests set it): a day not over by then is partial. */
  now?: number;
  /** Stops it: the agents are closed, nothing is written, and makeDay throws Stopped. */
  signal?: AbortSignal;
  progress?: (source: string, progress: SourceProgress) => void;
};

export type Made = {
  /** The page; null with prepareOnly. */
  file: string | null;
  /** The prompts written. */
  prompts: string[];
  pages: SourcePage[];
};

export async function makeDay(options: MakeOptions): Promise<Made> {
  const day = dayOf(options.date);
  const folder = join(options.out, day.date);
  mkdirSync(folder, { recursive: true });
  // The agents' working folder: empty, so there's nothing there for them to read.
  const work = join(dirname(options.out), "agent-work");
  mkdirSync(work, { recursive: true });
  const template = readFileSync(join(options.root, "prompts/digest.md"), "utf8");
  const now = options.now ?? Math.floor(Date.now() / 1000);
  // When the summaries were written: now, or (rendering again) when they were saved.
  const written: number[] = [];
  const names = options.sources?.length ? options.sources : Object.keys(SOURCES);
  const prompts: string[] = [];
  // the summaries, written once every source is done (none if it's stopped)
  const writes: [string, string][] = [];

  async function buildSource(name: string, setup: SourceSetup, day: Day): Promise<SourcePage> {
    const started = Date.now();
    const report = (state: SourceProgress["state"], extra: Partial<SourceProgress> = {}) =>
      options.progress?.(name, {
        label: setup.label,
        state,
        seconds: Math.round((Date.now() - started) / 1000),
        chars: 0,
        ...extra,
      });
    const threads = threadsOfDay(options.db, name, day);
    const picked = candidates(options.db, threads, setup.pack);
    const pack = packText(setup.label, day, picked, setup.pack);
    const prompt = template
      .replaceAll("{{label}}", setup.label)
      .replaceAll("{{date}}", day.date)
      .replaceAll("{{notes}}", setup.notes)
      .replace("{{pack}}", () => pack);
    const promptFile = join(folder, `${name}.prompt.md`);
    writeFileSync(promptFile, prompt);
    prompts.push(promptFile);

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
    if (options.prepareOnly) return page;

    const summaryFile = join(folder, `${name}.json`);
    try {
      let summary: Summary;
      if (options.renderOnly) {
        if (!existsSync(summaryFile)) throw new Error(`no ${name}.json in ${folder}`);
        const saved = JSON.parse(readFileSync(summaryFile, "utf8")) as {
          agent?: string;
          created?: number;
          summary?: Summary;
        };
        if (typeof saved.created === "number") written.push(saved.created);
        summary = parseSummary(JSON.stringify(saved.summary ?? saved));
        page.agent = saved.agent ?? "an agent run by hand";
      } else if (threads.length === 0) {
        throw new Error("nothing to summarise");
      } else {
        report("thinking");
        let chars = 0;
        let reported = 0;
        const { text: answer, by } = await summarise(prompt, {
          agent: options.agent,
          model: options.model,
          effort: options.effort,
          root: options.root,
          cwd: work,
          signal: options.signal,
          progress: (event) => {
            if (event.type !== "text") return;
            chars += event.text.length;
            // as it's written, but not for every chunk
            if (Date.now() - reported > 700) {
              reported = Date.now();
              report("writing", { chars });
            }
          },
        });
        page.agent = by;
        writes.push([join(folder, `${name}.answer.txt`), answer]);
        summary = parseSummary(answer);
        writes.push([summaryFile, JSON.stringify({ agent: by, created: now, summary }, null, 2)]);
        report("done", { chars, by });
      }
      page.summary = summary;
      page.unknown = unknownRefs(summary, known);
      page.covered = coveredThreads(summary);
    } catch (error) {
      page.error = (error as Error).message;
      if (error instanceof Stopped) report("stopped");
      else report("failed", { error: page.error });
    }
    return page;
  }

  const pages = await Promise.all(names.map((name) => buildSource(name, SOURCES[name]!, day)));
  if (options.signal?.aborted) throw new Stopped();
  for (const [file, content] of writes) writeFileSync(file, content);
  if (options.prepareOnly) return { file: null, prompts, pages };
  const file = join(folder, "index.html");
  const marker = join(folder, "partial.json");
  // A page rendered again keeps its time: a day made "so far" covers up to when it was made, not now.
  const generated = written.length > 0 ? Math.max(...written) : now;
  const partial = day.to > generated;
  if (partial) writeFileSync(marker, `${JSON.stringify({ asOf: generated })}\n`);
  else rmSync(marker, { force: true });
  writeFileSync(file, renderPage({ date: day.date, generated, sources: pages, partial }));
  writeDayIndex(options.out);
  return { file, prompts, pages };
}
