// Syncing the archive from another program (the server before "today so far", the daily run): the sync
// command (app/sync.ts) as its own process, so its work and memory stay out of the caller's. Its report
// goes to the caller's stderr.

import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { command } from "./place.ts";
import { createInterface } from "node:readline";
import type { SyncStep } from "./sync.ts";
import { Stopped } from "./summarise.ts";

/** A step of the sync, with its place among all of them (each source's posts, then comments). */
export type SyncProgress = SyncStep & { phase: number; phases: number };

/**
 * Runs digest's sync command (`node app/sync.ts --quiet --progress`, src/place.ts) on the archive `db`;
 * resolves when it's done, fails if it fails. `signal` stops it (the sync keeps what it wrote: the archive stays whole); `progress` hears of
 * each page it reads.
 */
export function runSync(
  db: string,
  signal?: AbortSignal,
  progress?: (step: SyncProgress) => void,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Stopped());
  return new Promise((resolve, reject) => {
    const sync = command("sync", ["--quiet", "--progress", "--db", db]);
    const child = spawn(sync.command, sync.args, {
      cwd: dirname(db),
      env: { ...process.env, ...sync.env },
      stdio: ["ignore", "pipe", "inherit"],
    });
    // its progress lines to `progress`; the rest (the report at the end) to the caller's output
    createInterface({ input: child.stdout! }).on("line", (line) => {
      if (!line.startsWith("progress ")) {
        process.stdout.write(`${line}\n`);
        return;
      }
      try {
        progress?.(JSON.parse(line.slice("progress ".length)) as SyncProgress);
      } catch {
        // not one of ours after all
      }
    });
    const stop = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", stop, { once: true });
    child.on("error", reject);
    child.on("close", (code, killed) => {
      signal?.removeEventListener("abort", stop);
      if (code === 0) resolve();
      else if (signal?.aborted) reject(new Stopped());
      else reject(new Error(`the sync ${killed ? `was stopped (${killed})` : `failed (exit ${code})`}`));
    });
  });
}

/**
 * A sync step for the page: "Hacker News comments, up to 18:40 · 1,234 new", or while a busy server is
 * waited on "… · server busy, retry 2/6 in 4s", and how far overall.
 */
export function syncDetail(step: SyncProgress): { detail: string; share: number } {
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
  const status = step.retry
    ? `server busy, retry ${step.retry.attempt}/${step.retry.tries} in ${step.retry.seconds}s`
    : `${step.fresh.toLocaleString("en")} new`;
  return {
    detail: `${step.source} ${step.kind}, up to${day} ${clock} · ${status}`,
    share: (step.phase + within) / step.phases,
  };
}
