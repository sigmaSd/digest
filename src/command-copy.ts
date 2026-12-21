// digest's command line for the terminal and for agents (skill/SKILL.md), without starting the app: an installed
// digest keeps a copy of the command (app/cli.ts and app/sync.ts, packed, with what they import and the skill) in
// its data folder, <data>/command/cli.mjs, which any Node 24 runs. The packed originals are inside the AppImage or
// app.asar, where only digest's own Electron can read them, and it took a whole app starting for each question.
//
// Written when the app starts, at the morning run and by `digest skill --install`, so it stays this version's. The
// copy finds its data by where it is (src/place.ts). Without Node, `digest <command>` still works, on Electron.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { APP_DIR, dataPaths, INSTALLED } from "./place.ts";

/** The packed files `entries` need, themselves first: each one's imports of its neighbours, followed. */
function withImports(folder: string, entries: string[]): Map<string, string> {
  const files = new Map<string, string>();
  const wanted = [...entries];
  for (let name = wanted.shift(); name; name = wanted.shift()) {
    if (files.has(name)) continue;
    const code = readFileSync(join(folder, name), "utf8");
    files.set(name, code);
    for (const found of code.matchAll(/(?:from|import)\s*\(?\s*["']\.\/([\w.-]+\.mjs)["']/g))
      wanted.push(found[1]!);
  }
  return files;
}

/** Writes the copy of `app` (digest's folder, packed) to `to`; what's already right is left alone. */
export function copyCommand(app: string, to: string) {
  const files = withImports(join(app, "dist/app"), ["cli.mjs", "sync.mjs"]);
  const { version } = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as { version: string };
  files.set("skill/SKILL.md", readFileSync(join(app, "skill/SKILL.md"), "utf8"));
  // what marks digest's folder (src/place.ts APP_DIR)
  files.set("package.json", `${JSON.stringify({ name: "digest-command", version, type: "module" })}\n`);
  // the two commands last: one started meanwhile finds what it imports, this version's or the last one's
  for (const [name, content] of [...files].reverse()) {
    const file = join(to, name);
    if (existsSync(file) && readFileSync(file, "utf8") === content) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  for (const name of readdirSync(to)) if (name.endsWith(".mjs") && !files.has(name)) rmSync(join(to, name));
}

/** Keeps the copy up to date, from an installed digest; from a checkout, `node app/cli.ts` needs none. */
export function keepCommand() {
  if (!INSTALLED) return;
  try {
    copyCommand(APP_DIR, dataPaths().command);
  } catch (error) {
    console.error(`the command's copy: ${(error as Error).message}`); // not worth failing for: the app's own works
  }
}
