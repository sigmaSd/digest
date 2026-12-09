// `digest <command>` (or `node app/cli.ts <command>`): digest's data from the command line, for you or for an
// agent outside the app, which learns these commands from digest's skill (skill/SKILL.md, `digest skill
// --install`). Everything but sync only reads, with the archive opened read-only (src/archive.ts, the same
// readers as the in-app chat's tools).
//
//   days                          the days with a digest, and the archived days without one
//   show [DATE] [SOURCE]          what a day's digest said (default: yesterday, every source)
//   thread REF                    one thread and its best comments (REF like hn/50646108)
//   day DATE SOURCE [--limit N]   a day's threads, most active first
//   sql "SELECT …"                a read-only query
//   status                        how fresh the archive is
//   sync [OPTIONS]                bring the archive up to date (app/sync.ts; its own --help)
//   skill [--install]             print the skill, or install it for Claude Code, Codex and opencode
//   --data DIR                    (before the command) the data folder, instead of src/place.ts's
//
// The installed app runs this through its own binary (shell/electron/main.ts): `digest show` starts no window.

import { spawn } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { day, days, digest, openArchive, sql, status, thread } from "../src/archive.ts";
import { yesterday } from "../src/pack.ts";
import { APP_DIR, command, dataPaths, INSTALLED } from "../src/place.ts";

const USAGE = `usage: digest <command>

  days                          the days with a digest, and the archived days without one
  show [DATE] [SOURCE]          what a day's digest said (default: yesterday, every source)
  thread REF                    one thread and its best comments (REF like hn/50646108)
  day DATE SOURCE [--limit N]   a day's threads, most active first (60)
  sql "SELECT …"                a read-only query on the archive
  status                        how fresh the archive is
  sync [OPTIONS]                bring the archive up to date (digest sync --help)
  skill [--install]             print the skill for AI agents, or install it

DATE is YYYY-MM-DD (a local day), SOURCE hn or localllama.
--data DIR before the command reads another data folder than ${dataPaths().data}.`;

/**
 * How an agent runs this command here: the installed app's binary, or Node on the checkout, with the data
 * folder in use now (a checkout's launcher may point it elsewhere than data/).
 */
function invocation(): string {
  const quote = (path: string) => (/\s/.test(path) ? `"${path}"` : path);
  if (!INSTALLED) return `node ${quote(join(APP_DIR, "app", "cli.ts"))} --data ${quote(dataPaths().data)}`;
  // an AppImage runs from a mount that is gone once it quits: its own file is $APPIMAGE
  return quote(process.env.APPIMAGE ?? process.execPath);
}

function skill(): string {
  return readFileSync(join(APP_DIR, "skill", "SKILL.md"), "utf8").replaceAll("{{digest}}", invocation());
}

/** The skill in ~/.agents/skills (Codex, opencode), and linked from ~/.claude/skills (Claude Code). */
function installSkill(): string[] {
  const folder = join(homedir(), ".agents", "skills", "digest");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), skill());
  const done = [join(folder, "SKILL.md")];
  const claude = join(homedir(), ".claude", "skills", "digest");
  let there = false;
  try {
    lstatSync(claude);
    there = true;
  } catch {
    // not yet
  }
  if (!there) {
    mkdirSync(join(homedir(), ".claude", "skills"), { recursive: true });
    try {
      symlinkSync(folder, claude, "dir");
    } catch {
      // no symlinks (Windows without developer mode): a copy
      mkdirSync(claude, { recursive: true });
      writeFileSync(join(claude, "SKILL.md"), skill());
    }
    done.push(claude);
  } else if (!lstatSync(claude).isSymbolicLink()) {
    writeFileSync(join(claude, "SKILL.md"), skill());
    done.push(join(claude, "SKILL.md"));
  }
  return done;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const argv = process.argv.slice(2);
if (argv[0] === "--data") {
  if (!argv[1]) fail("usage: digest --data DIR <command>");
  process.env.DIGEST_DATA = argv[1]; // and so to sync's own process
  argv.splice(0, 2);
}
const [name, ...args] = argv;
const paths = dataPaths();
const archive = () => openArchive(paths.db);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

try {
  switch (name) {
    case "days":
      console.log(days(archive(), paths.digests));
      break;
    case "show": {
      const date = args.find((arg) => DATE.test(arg)) ?? yesterday();
      const source = args.find((arg) => !DATE.test(arg));
      console.log(digest(archive(), paths.digests, date, source));
      break;
    }
    case "thread":
      if (!args[0]) fail("usage: digest thread REF (like hn/50646108)");
      console.log(thread(archive(), args[0]));
      break;
    case "day": {
      const at = args.indexOf("--limit");
      const limit = at >= 0 ? Number(args.splice(at, 2)[1]) : 60;
      if (!args[0] || !args[1] || !(limit > 0)) fail("usage: digest day DATE SOURCE [--limit N]");
      console.log(day(archive(), args[0], args[1], limit));
      break;
    }
    case "sql":
      if (args.length === 0) fail('usage: digest sql "SELECT …"');
      console.log(sql(archive(), args.join(" ")));
      break;
    case "status":
      console.log(status(archive()));
      break;
    case "sync": {
      const run = command("sync", args);
      const child = spawn(run.command, run.args, { stdio: "inherit", env: { ...process.env, ...run.env } });
      child.on("exit", (code) => process.exit(code ?? 1));
      break;
    }
    case "skill":
      if (args.includes("--install")) {
        for (const path of installSkill()) console.log(`installed ${path}`);
      } else process.stdout.write(skill());
      break;
    case "help":
    case "--help":
    case "-h":
    case undefined:
      console.log(USAGE);
      break;
    default:
      fail(`unknown command "${name}"\n\n${USAGE}`);
  }
} catch (error) {
  fail(`digest ${name}: ${(error as Error).message}`);
}
