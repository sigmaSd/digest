// The server's digest jobs: a few days at a time, the oldest asked first, each source's progress passed on,
// a day not queued twice, and a failure reported (all sources failed, or the job itself).

import { expect, test } from "vite-plus/test";
import { Jobs, type Job } from "../src/jobs.ts";
import type { SourceProgress } from "../src/make-day.ts";

const progress = (state: SourceProgress["state"], error?: string): SourceProgress => ({
  label: "Hacker News",
  state,
  seconds: 1,
  chars: 0,
  ...(error ? { error } : {}),
});

/** A make function whose days finish when the test says so. */
function controlled() {
  const pending = new Map<
    string,
    { report: (source: string, p: SourceProgress) => void; finish: () => void; fail: (e: Error) => void }
  >();
  const started: string[] = [];
  const make = (date: string, report: (source: string, p: SourceProgress) => void) =>
    new Promise<void>((finish, fail) => {
      started.push(date);
      pending.set(date, { report, finish, fail });
    });
  return { make, pending, started };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("jobs: two at a time, the oldest asked first, a day not queued twice", async () => {
  const { make, pending, started } = controlled();
  const jobs = new Jobs(make, 2);
  const seen: Job[][] = [];
  jobs.watch((list) => seen.push(structuredClone(list)));

  jobs.make("2026-11-25");
  jobs.make("2026-11-26");
  jobs.make("2026-11-27");
  expect(jobs.make("2026-11-26").state).toBe("running"); // the same job back
  expect(started).toEqual(["2026-11-25", "2026-11-26"]);
  expect(jobs.list().map((job) => `${job.date}:${job.state}`)).toEqual([
    "2026-11-27:queued",
    "2026-11-26:running",
    "2026-11-25:running",
  ]);

  pending.get("2026-11-25")!.report("hn", progress("writing"));
  expect(jobs.list().find((job) => job.date === "2026-11-25")!.sources.hn!.state).toBe("writing");
  pending.get("2026-11-25")!.report("hn", progress("done"));
  pending.get("2026-11-25")!.finish();
  await tick();
  expect(started).toEqual(["2026-11-25", "2026-11-26", "2026-11-27"]);
  expect(jobs.list().find((job) => job.date === "2026-11-25")!.state).toBe("done");
  expect(seen.length).toBeGreaterThan(5);
});

test("jobs: failed when every source failed or the job threw; made again when asked again", async () => {
  const { make, pending } = controlled();
  const jobs = new Jobs(make, 1);
  jobs.make("2026-11-25");
  pending.get("2026-11-25")!.report("hn", progress("failed", "no model"));
  pending.get("2026-11-25")!.finish();
  await tick();
  expect(jobs.list()[0]).toMatchObject({ state: "failed", error: "Hacker News: no model" });

  jobs.make("2026-11-25");
  expect(jobs.list()[0]!.state).toBe("running");
  pending.get("2026-11-25")!.fail(new Error("archive locked"));
  await tick();
  expect(jobs.list()[0]).toMatchObject({ state: "failed", error: "archive locked" });
});

test("jobs: a day waiting or under way can be stopped; it ends as stopped, and the next one starts", async () => {
  const started: string[] = [];
  const jobs = new Jobs(
    (date, _report, signal) =>
      new Promise<void>((_finish, fail) => {
        started.push(date);
        signal.addEventListener("abort", () => fail(new Error("closed")));
      }),
    1,
  );
  jobs.make("2026-11-25");
  jobs.make("2026-11-26");
  jobs.make("2026-11-27");
  expect(jobs.stop("2026-11-26")).toBe(true); // waiting: never starts
  expect(jobs.stop("2026-11-25")).toBe(true); // under way
  await tick();
  expect(jobs.list().map((job) => `${job.date}:${job.state}`)).toEqual([
    "2026-11-27:running",
    "2026-11-26:stopped",
    "2026-11-25:stopped",
  ]);
  expect(started).toEqual(["2026-11-25", "2026-11-27"]);
  expect(jobs.stop("2026-11-24")).toBe(false);
  expect(jobs.list().find((job) => job.date === "2026-11-25")!.error).toBeUndefined();
});
