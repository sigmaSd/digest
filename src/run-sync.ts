// Syncing the archive from another program (the server before "today so far", the daily run): the sync
// command (app/sync.ts) as its own process, so its work and memory stay out of the caller's. Its report
// goes to the caller's stderr.

import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { SyncStep } from "./sync.ts";
import { Stopped } from "./summarise.ts";

/** A step of the sync, with its place among all of them (each source's posts, then comments). */
export type SyncProgress = SyncStep & { phase: number; phases: number };

/**
 * Runs `node app/sync.ts --quiet --progress` in digest's folder `root`; resolves when it's done, fails if
 * it fails. `signal` stops it (the sync keeps what it wrote: the archive stays whole); `progress` hears of
 * each page it reads.
 */
export function runSync(
  root: string,
  db?: string,
  signal?: AbortSignal,
  progress?: (step: SyncProgress) => void,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Stopped());
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [join(root, "app/sync.ts"), "--quiet", "--progress", ...(db ? ["--db", db] : [])],
      {
        cwd: root,
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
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
