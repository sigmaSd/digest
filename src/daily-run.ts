// The daily run (app/daily.ts, what the timer starts) told to the app: its jobs, in the server's shape
// (src/jobs.ts), in a file beside the archive that the run rewrites as it goes and the server reads every few
// seconds. So the page shows the morning's sync and days like the ones it asked for itself, and a day the run
// is making isn't asked for twice.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Job } from "./jobs.ts";

export type DailyRun = {
  /** The run's process: gone before `ended`, the run was stopped (or crashed). */
  pid: number;
  started: number;
  /** When the file was last written (ms). */
  at: number;
  ended?: number;
  /** In the order they were asked for. */
  jobs: Job[];
};

/** Where a run on the archive `db` tells of itself. */
export function runFile(db: string): string {
  return join(dirname(db), "daily-run.json");
}

export function writeRun(file: string, run: DailyRun): void {
  // whole or not at all, for the server reading it meanwhile
  const fresh = `${file}.${process.pid}.tmp`;
  writeFileSync(fresh, JSON.stringify(run));
  renameSync(fresh, file);
}

export function readRun(file: string): DailyRun | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as DailyRun;
  } catch {
    return null; // no run yet
  }
}

/**
 * The run's jobs as they stand, marked as the daily run's: none for a run over for ten minutes (the page shows
 * a finished job that long); a run whose process is gone before it ended, its unfinished jobs stopped.
 */
export function runJobs(run: DailyRun, now = Date.now(), alive = processAlive): Job[] {
  if (now - (run.ended ?? run.at) > 600_000 && (run.ended || !alive(run.pid))) return [];
  const over = !run.ended && !alive(run.pid);
  return run.jobs.map((job) =>
    over && (job.state === "queued" || job.state === "running")
      ? { ...job, state: "stopped", finished: run.at, daily: true }
      : { ...job, daily: true },
  );
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"; // there, someone else's
  }
}
