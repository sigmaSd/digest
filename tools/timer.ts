// `node tools/timer.ts` (or `pnpm timer`): installs the daily timer, a systemd user timer that runs
// `pnpm daily` (app/daily.ts) every morning: sync, then make the days with no digest. If the computer was
// off or asleep at that time, it runs when it's back. `--remove` takes it out again. The page's "Daily"
// button does the same (src/timer.ts, shared by both).
//
//   --at 07:00          when (local time)
//   --agent codex       who writes the digests, --model, --effort: set in the timer only when given here;
//                       otherwise each run takes digest's defaults then (src/summarise.ts)
//   --remove
//
// It writes ~/.config/systemd/user/digest-daily.{service,timer}. Its runs: `journalctl --user -u digest-daily`;
// the next one: `systemctl --user list-timers digest-daily`.

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AGENTS } from "acp-chat";
import { type Writer } from "../src/summarise.ts";
import {
  defaultPlace,
  installTimer,
  removeTimer,
  TIME,
  TIMER,
  timerNode,
  timerStatus,
} from "../src/timer.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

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
  if (flag === "--at" && value && TIME.test(value)) options.at = value;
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

const place = defaultPlace();
if (options.remove) {
  await removeTimer(place);
  console.log("The daily timer is removed.");
  process.exit(0);
}

await installTimer(place, {
  root,
  node: timerNode(),
  path: process.env.PATH ?? "/usr/bin:/bin",
  at: options.at,
  asked,
});
const status = await timerStatus(place);
console.log(`The daily timer is on: every day at ${status.at}, ${status.by}.`);
execFileSync("systemctl", ["--user", "list-timers", `${TIMER}.timer`, "--no-pager"], { stdio: "inherit" });
