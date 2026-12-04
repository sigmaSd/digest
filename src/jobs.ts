// The local server's digest jobs: days to make (src/make-day.ts), a few at a time, each with how its sources
// are going, for the page's progress bar. A day already queued or being made isn't queued twice; a day
// made or failed can be asked for again. A job waiting or under way can be stopped: the day stays as it
// was. The daily run's jobs (src/daily-run.ts) show among them: a day it has waiting or under way isn't
// asked for again, and it isn't stopped from here.

import type { SourceProgress } from "./make-day.ts";

export type Job = {
  date: string;
  state: "queued" | "running" | "done" | "failed" | "stopped";
  sources: Record<string, SourceProgress>;
  error?: string;
  /** When it was asked for, started and finished (ms). */
  asked: number;
  started?: number;
  finished?: number;
  /** The daily run's (the timer's), not this server's. */
  daily?: true;
};

/** Makes one day, telling how each source is going; `signal` stops it. */
export type MakeJob = (
  date: string,
  progress: (source: string, progress: SourceProgress) => void,
  signal: AbortSignal,
) => Promise<void>;

export class Jobs {
  #make: MakeJob;
  #parallel: number;
  #jobs = new Map<string, Job>();
  #listeners = new Set<(jobs: Job[]) => void>();
  #stops = new Map<string, AbortController>();

  constructor(make: MakeJob, parallel = 2) {
    this.#make = make;
    this.#parallel = parallel;
  }

  /** The jobs, the latest asked for first; finished ones stay until asked for again. */
  list(): Job[] {
    // the map keeps the order they were asked in (a day asked again moves to the end)
    return [...this.#jobs.values()].reverse();
  }

  /** Queues a day (or gives back its job if it's already queued or running). */
  make(date: string): Job {
    const known = this.#jobs.get(date);
    if (known && (known.state === "queued" || known.state === "running")) return known;
    const job: Job = { date, state: "queued", sources: {}, asked: Date.now() };
    this.#jobs.delete(date);
    this.#jobs.set(date, job);
    this.#changed();
    this.#next();
    return job;
  }

  /**
   * The daily run's jobs as they stand (src/daily-run.ts), each in the place of this server's job for its day
   * unless that one is waiting, under way or asked for after it.
   */
  mirror(outside: Job[]): void {
    let changed = false;
    for (const job of outside) {
      const known = this.#jobs.get(job.date);
      const ours = known && !known.daily;
      if (ours && (known.state === "queued" || known.state === "running" || known.asked > job.asked))
        continue;
      if (known && JSON.stringify(known) === JSON.stringify(job)) continue;
      // a job new here goes last, as just asked for; one known keeps its place
      if (ours) this.#jobs.delete(job.date);
      this.#jobs.set(job.date, job);
      changed = true;
    }
    if (changed) this.#changed();
  }

  /** Stops a day waiting or being made; false when there's none (or it's the daily run's). */
  stop(date: string): boolean {
    const job = this.#jobs.get(date);
    if (job?.daily) return false;
    if (job?.state === "queued") {
      job.state = "stopped";
      job.finished = Date.now();
      this.#changed();
      return true;
    }
    const running = this.#stops.get(date);
    if (job?.state !== "running" || !running) return false;
    running.abort(); // the job ends as stopped when its work has let go
    return true;
  }

  /** Calls `listener` with every change; gives back how to stop. */
  watch(listener: (jobs: Job[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #next(): void {
    const running = this.list().filter((job) => job.state === "running" && !job.daily).length;
    if (running >= this.#parallel) return;
    // oldest asked first
    const job = this.list()
      .reverse()
      .find((candidate) => candidate.state === "queued" && !candidate.daily);
    if (!job) return;
    job.state = "running";
    job.started = Date.now();
    const stop = new AbortController();
    this.#stops.set(job.date, stop);
    this.#changed();
    void this.#make(
      job.date,
      (source, progress) => {
        job.sources[source] = progress;
        this.#changed();
      },
      stop.signal,
    )
      .then(
        () => {
          // the sources only: a step before them (the "sync") isn't one
          const sources = Object.entries(job.sources)
            .filter(([key]) => key !== "sync")
            .map(([, source]) => source);
          const failed = sources.filter((source) => source.state === "failed");
          job.state = failed.length > 0 && failed.length === sources.length ? "failed" : "done";
          if (job.state === "failed")
            job.error = failed.map((source) => `${source.label}: ${source.error}`).join("; ");
        },
        (error: Error) => {
          if (stop.signal.aborted) job.state = "stopped";
          else {
            job.state = "failed";
            job.error = error.message;
          }
        },
      )
      .finally(() => {
        this.#stops.delete(job.date);
        job.finished = Date.now();
        this.#changed();
        this.#next();
      });
    this.#next();
  }

  #changed(): void {
    const jobs = this.list();
    for (const listener of this.#listeners) listener(jobs);
  }
}
