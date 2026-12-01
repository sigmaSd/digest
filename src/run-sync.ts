// Syncing the archive from another program (the server before "today so far", the daily run): the sync
// command (app/sync.ts) as its own process, so its work and memory stay out of the caller's. Its report
// goes to the caller's stderr.

import { spawn } from "node:child_process";
import { join } from "node:path";

/** Runs `node app/sync.ts --quiet` in digest's folder `root`; resolves when it's done, fails if it fails. */
export function runSync(root: string, db?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [join(root, "app/sync.ts"), "--quiet", ...(db ? ["--db", db] : [])],
      {
        cwd: root,
        stdio: ["ignore", "inherit", "inherit"],
      },
    );
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`the sync ${signal ? `was stopped (${signal})` : `failed (exit ${code})`}`));
    });
  });
}
