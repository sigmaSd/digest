// The command line's copy in the data folder (src/command-copy.ts): the two commands with everything they import,
// kept this version's, and nothing of the rest of the app.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { copyCommand } from "../src/command-copy.ts";

const root = fileURLToPath(
  new URL(`../node_modules/.cache/digest-tests/command-${process.env.VITEST_POOL_ID ?? 0}/`, import.meta.url),
);

test("the command's copy: what it imports comes along, and an update replaces it", () => {
  rmSync(root, { recursive: true, force: true });
  const app = join(root, "app");
  const to = join(root, "data", "command");
  mkdirSync(join(app, "dist/app"), { recursive: true });
  mkdirSync(join(app, "skill"));
  const pack = (name: string, code: string) => writeFileSync(join(app, "dist/app", name), code);
  writeFileSync(join(app, "package.json"), '{"version":"1.0.0"}');
  writeFileSync(join(app, "skill/SKILL.md"), "the skill");
  pack("cli.mjs", 'import { a } from "./archive-1.mjs";\nimport { join } from "node:path";\n');
  pack("sync.mjs", 'import{b}from"./db-1.mjs";');
  pack("archive-1.mjs", 'import "./db-1.mjs";');
  pack("db-1.mjs", "export const b = 1;");
  pack("electron.mjs", 'import "electron";');
  copyCommand(app, to);
  const command = ["archive-1.mjs", "cli.mjs", "db-1.mjs", "package.json", "skill", "sync.mjs"];
  expect(readdirSync(to).sort()).toEqual(command);
  expect(readFileSync(join(to, "skill/SKILL.md"), "utf8")).toBe("the skill");

  // the next version: its pieces have other names, and the old ones go
  writeFileSync(join(app, "package.json"), '{"version":"1.0.1"}');
  pack("cli.mjs", 'import { a } from "./archive-2.mjs";');
  pack("archive-2.mjs", 'import "./db-1.mjs";');
  copyCommand(app, to);
  expect(readdirSync(to).sort()).toEqual(command.map((name) => name.replace("archive-1", "archive-2")));
  expect(readFileSync(join(to, "cli.mjs"), "utf8")).toContain("archive-2");
  expect(readFileSync(join(to, "package.json"), "utf8")).toContain("1.0.1");
});
