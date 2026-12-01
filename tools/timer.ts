// `node tools/timer.ts` (or `pnpm timer`): installs the daily timer, a systemd user timer that runs
// `pnpm daily` (app/daily.ts) every morning: sync, then make the days with no digest. If the computer was
// off or asleep at that time, it runs when it's back. `--remove` takes it out again.
//
//   --at 07:00          when (local time)
//   --agent codex       who writes the digests, --model, --effort: set in the timer only when given here;
//                       otherwise each run takes digest's defaults then (src/summarise.ts)
//   --remove
//
// It writes ~/.config/systemd/user/digest-daily.{service,timer}. Its runs: `journalctl --user -u digest-daily`;
// the next one: `systemctl --user list-timers digest-daily`.

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS } from "acp-chat";
import { writer, type Writer } from "../src/summarise.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const units = join(homedir(), ".config/systemd/user");
const NAME = "digest-daily";

const options = { at: "07:00", remove: false };
const asked: Partial<Writer> = {};
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index++) {
  const [flag, inline] = argv[index]!.split("=", 2);
  if (flag === "--remove") {
    options.remove = true;
    continue;
  }
  const value = inline ?? argv[++index];
  if (flag === "--at" && value && /^\d{1,2}:\d{2}$/.test(value)) options.at = value;
  else if (flag === "--agent" && value && value in AGENTS) asked.agent = value;
  else if (flag === "--model" && value) asked.model = value;
  else if (flag === "--effort" && value) asked.effort = value;
  else {
    console.error(
      "usage: node tools/timer.ts [--at 07:00] [--agent claude|codex|opencode] [--model NAME] [--effort LEVEL] | --remove",
    );
    process.exit(1);
  }
}

const systemctl = (...args: string[]) => execFileSync("systemctl", ["--user", ...args], { stdio: "inherit" });

if (options.remove) {
  try {
    systemctl("disable", "--now", `${NAME}.timer`);
  } catch {
    // not installed: nothing to stop
  }
  rmSync(join(units, `${NAME}.service`), { force: true });
  rmSync(join(units, `${NAME}.timer`), { force: true });
  systemctl("daemon-reload");
  console.log("The daily timer is removed.");
  process.exit(0);
}

// Node through the vite-plus shim when there is one (it stays put when Node updates), else this Node.
const shim = join(homedir(), ".local/share/vite-plus/bin/node");
const node = process.env.PATH?.split(":").some((folder) => folder === dirname(shim))
  ? shim
  : process.execPath;
const environment = [
  // the agents' adapters are Node scripts (`#!/usr/bin/env node`), and opencode may be anywhere on PATH
  `PATH=${process.env.PATH ?? "/usr/bin:/bin"}`,
  ...(asked.agent ? [`DIGEST_AGENT=${asked.agent}`] : []),
  ...(asked.model ? [`DIGEST_MODEL=${asked.model}`] : []),
  ...(asked.effort ? [`DIGEST_EFFORT=${asked.effort}`] : []),
];

mkdirSync(units, { recursive: true });
writeFileSync(
  join(units, `${NAME}.service`),
  `# Written by ${root}tools/timer.ts: sync the archive, then make the missing daily digests.
[Unit]
Description=digest: sync and make the missing daily digests

[Service]
Type=oneshot
WorkingDirectory=${root}
${environment.map((line) => `Environment="${line.replaceAll('"', '\\"')}"`).join("\n")}
ExecStart=${node} ${root}app/daily.ts
# a sync and two summaries at most a few hundred MB; never enough to starve the desktop
MemoryMax=3G
MemorySwapMax=0
Nice=10
TimeoutStartSec=2h
`,
);
writeFileSync(
  join(units, `${NAME}.timer`),
  `# Written by ${root}tools/timer.ts.
[Unit]
Description=digest: every morning at ${options.at}

[Timer]
OnCalendar=*-*-* ${options.at}:00
# off or asleep at that time: run once it's back
Persistent=true
RandomizedDelaySec=2min

[Install]
WantedBy=timers.target
`,
);
systemctl("daemon-reload");
systemctl("enable", "--now", `${NAME}.timer`);
console.log(
  `The daily timer is on: every day at ${options.at}, ${(({ agent, model, effort }) => [agent, model, effort && `effort ${effort}`])(writer(asked, {})).filter(Boolean).join(" · ")}.`,
);
execFileSync("systemctl", ["--user", "list-timers", `${NAME}.timer`, "--no-pager"], { stdio: "inherit" });
