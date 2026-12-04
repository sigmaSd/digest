// The daily run told to the app (src/daily-run.ts): its file written whole and read back, its jobs marked as
// its own, stopped when its process went away before it ended, and none once it's been over a while.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { type DailyRun, readRun, runFile, runJobs, writeRun } from "../src/daily-run.ts";

const run = (over: Partial<DailyRun> = {}): DailyRun => ({
  pid: 4242,
  started: 1_000,
  at: 2_000,
  jobs: [
    { date: "sync", state: "done", sources: {}, asked: 1_000, finished: 1_500 },
    { date: "2026-12-03", state: "running", sources: {}, asked: 1_500, started: 1_500 },
    { date: "2026-12-02", state: "queued", sources: {}, asked: 1_500 },
  ],
  ...over,
});

test("daily run: written beside the archive, read back; none before the first run", () => {
  const folder = mkdtempSync(join(tmpdir(), "digest-daily-run-"));
  const file = runFile(join(folder, "digest.db"));
  expect(file).toBe(join(folder, "daily-run.json"));
  expect(readRun(file)).toBeNull();
  writeRun(file, run());
  expect(readRun(file)).toEqual(run());
});

test("daily run: its jobs marked as its; stopped when its process is gone; none ten minutes after", () => {
  const alive = () => true;
  const gone = () => false;
  const states = (jobs: { date: string; state: string }[]) => jobs.map((job) => `${job.date}:${job.state}`);

  const going = runJobs(run(), 3_000, alive);
  expect(states(going)).toEqual(["sync:done", "2026-12-03:running", "2026-12-02:queued"]);
  expect(going.every((job) => job.daily)).toBe(true);

  const crashed = runJobs(run(), 3_000, gone);
  expect(states(crashed)).toEqual(["sync:done", "2026-12-03:stopped", "2026-12-02:stopped"]);
  expect(crashed[1]!.finished).toBe(2_000);

  // over ten minutes: nothing left to show, ended or crashed; under way, however long, still shown
  expect(runJobs(run({ ended: 2_000 }), 2_000 + 600_001, alive)).toEqual([]);
  expect(runJobs(run(), 2_000 + 600_001, gone)).toEqual([]);
  expect(runJobs(run(), 2_000 + 600_001, alive)).toHaveLength(3);
});
