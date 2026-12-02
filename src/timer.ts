// The daily timer: a systemd user timer that runs app/daily.ts every morning (sync, then make the past
// week's missing days). Turned on, off and read here, for `pnpm timer` (tools/timer.ts) and the page's
// "Daily" button (app/serve.ts → src/site.ts /api/timer).
//
// It writes ~/.config/systemd/user/digest-daily.{service,timer}. Its state comes from systemd itself
// (`systemctl --user show`, times as epoch seconds), and what its last run did from that run's lines in
// the journal ("Making 2026-12-01…"). Everything that runs a command goes through a `Systemd` (tests give
// a fake one, and a folder of their own for the units).

import { execFile } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { AGENTS } from "@sigmasd/acp-chat";
import { APP_DIR, dataDir } from "./place.ts";
import { writer, type Writer } from "./summarise.ts";

export const TIMER = "digest-daily";

/** Runs `systemctl --user …` or `journalctl --user …`: its output, or a throw when it fails. */
export type Systemd = (command: "systemctl" | "journalctl", args: string[]) => Promise<string>;

export type TimerPlace = {
  /** Where the units go: ~/.config/systemd/user. */
  units: string;
  /** Where systemd keeps when each persistent timer last ran: ~/.local/share/systemd/timers. */
  stamps: string;
  systemd: Systemd;
  /** No systemd user timers on this system: Windows and macOS (their own schedulers aren't done yet). */
  unavailable?: boolean;
};

export type TimerStatus = {
  /** Whether this machine has systemd user units at all (Linux). */
  available: boolean;
  on: boolean;
  /** When, local "HH:MM". */
  at: string | null;
  /** Who writes the digests: "Codex · gpt-6.2-sol · effort high". */
  by: string;
  /** The next run (epoch seconds). */
  next: number | null;
  /** Running now. */
  running: boolean;
  last: {
    started: number;
    ended: number | null;
    ok: boolean;
    /** The days it made. */
    made: string[];
    /** Its last lines, when it failed. */
    log?: string[];
  } | null;
};

export const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

/** Running the real systemctl and journalctl. */
export const realSystemd: Systemd = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, ["--user", ...args], { timeout: 20_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).trim()));
      else resolve(stdout);
    });
  });

export const defaultPlace = (): TimerPlace => ({
  units: join(homedir(), ".config/systemd/user"),
  stamps: join(homedir(), ".local/share/systemd/timers"),
  systemd: realSystemd,
  unavailable: process.platform !== "linux",
});

/** A word of a unit file's command line, quoted when it needs to be (systemd's own quoting). */
const word = (text: string) =>
  /^[\w@%+=:,./-]+$/.test(text) ? text : `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/**
 * The two unit files: the service (digest's daily command, `exec`, in the data folder `work`, with the
 * environment given) and the timer (at `at`).
 */
export function timerUnits(options: { exec: string[]; work: string; at: string; environment: string[] }): {
  service: string;
  timer: string;
} {
  const { exec, work, at, environment } = options;
  const time = at.padStart(5, "0");
  return {
    service: `# Written by digest (src/timer.ts): sync the archive, then make the missing daily digests.
[Unit]
Description=digest: sync and make the missing daily digests

[Service]
Type=oneshot
WorkingDirectory=${work}
${environment.map((line) => `Environment=${word(line)}`).join("\n")}
ExecStart=${exec.map(word).join(" ")}
# a sync and two summaries at most a few hundred MB; never enough to starve the desktop
MemoryMax=3G
MemorySwapMax=0
Nice=10
TimeoutStartSec=2h
`,
    timer: `# Written by digest (src/timer.ts).
[Unit]
Description=digest: every morning at ${time}

[Timer]
OnCalendar=*-*-* ${time}:00
# off or asleep at that time: run once it's back
Persistent=true
RandomizedDelaySec=2min

[Install]
WantedBy=timers.target
`,
  };
}

/**
 * Writes the units and turns the timer on (again, at a new time: the writer pinned before stays pinned).
 * `asked`: who writes the digests, pinned in the service; else each run takes digest's defaults then.
 */
export async function installTimer(
  place: TimerPlace,
  options: DailyCommand & { path: string; at: string; asked?: Partial<Writer> },
): Promise<void> {
  if (!TIME.test(options.at)) throw new Error(`Not a time: ${options.at} (HH:MM)`);
  const asked = options.asked ?? {};
  const environment = [
    // the agents' adapters are Node scripts (`#!/usr/bin/env node`), and opencode may be anywhere on PATH
    `PATH=${options.path}`,
    ...options.environment,
    ...(asked.agent ? [`DIGEST_AGENT=${asked.agent}`] : []),
    ...(asked.model ? [`DIGEST_MODEL=${asked.model}`] : []),
    ...(asked.effort ? [`DIGEST_EFFORT=${asked.effort}`] : []),
  ];
  const units = timerUnits({ exec: options.exec, work: options.work, at: options.at, environment });
  mkdirSync(place.units, { recursive: true });
  writeFileSync(join(place.units, `${TIMER}.service`), units.service);
  writeFileSync(join(place.units, `${TIMER}.timer`), units.timer);
  // From now on, at that time: as if it had just run. Else systemd, finding the new time already gone by
  // today since the last run (Persistent=true), runs it at once: moved from 07:00 to 07:05 at 11:00, or
  // turned on again days after being turned off.
  mkdirSync(place.stamps, { recursive: true });
  const stamp = join(place.stamps, `stamp-${TIMER}.timer`);
  closeSync(openSync(stamp, "a"));
  const now = new Date(Date.now() - 1000);
  utimesSync(stamp, now, now);
  await place.systemd("systemctl", ["daemon-reload"]);
  await place.systemd("systemctl", ["enable", "--now", `${TIMER}.timer`]);
  // a new time: the timer takes it now, not after the next run
  await place.systemd("systemctl", ["restart", `${TIMER}.timer`]);
}

/** Turns the timer off and takes its units out. A run under way finishes. */
export async function removeTimer(place: TimerPlace): Promise<void> {
  try {
    await place.systemd("systemctl", ["disable", "--now", `${TIMER}.timer`]);
  } catch {
    // not installed: nothing to stop
  }
  rmSync(join(place.units, `${TIMER}.service`), { force: true });
  rmSync(join(place.units, `${TIMER}.timer`), { force: true });
  await place.systemd("systemctl", ["daemon-reload"]);
}

/** What the units pin (DIGEST_AGENT…) and when they run, read back from the files; null when there are none. */
export function readUnits(place: TimerPlace): { at: string | null; asked: Partial<Writer> } | null {
  let service: string;
  let timer: string;
  try {
    service = readFileSync(join(place.units, `${TIMER}.service`), "utf8");
    timer = readFileSync(join(place.units, `${TIMER}.timer`), "utf8");
  } catch {
    return null;
  }
  const asked: Partial<Writer> = {};
  // Environment=DIGEST_MODEL=sonnet, or quoted when it needs to be ("…", with \" and \\ inside)
  for (const [, quoted, plain] of service.matchAll(/^Environment=(?:"(.*)"|(\S*))$/gm)) {
    const line = quoted !== undefined ? quoted.replace(/\\(.)/g, "$1") : plain!;
    const pinned = /^DIGEST_(AGENT|MODEL|EFFORT)=(.*)$/.exec(line);
    if (pinned) asked[pinned[1]!.toLowerCase() as keyof Writer] = pinned[2]!;
  }
  const at = /^OnCalendar=\*-\*-\* (\d{2}:\d{2}):00$/m.exec(timer)?.[1] ?? null;
  return { at, asked };
}

/** The timer as systemd sees it, and what its last run did. */
export async function timerStatus(place: TimerPlace): Promise<TimerStatus> {
  const units = readUnits(place);
  const by = describe(writer(units?.asked ?? {}, {}));
  const off: TimerStatus = {
    available: true,
    on: false,
    at: null,
    by,
    next: null,
    running: false,
    last: null,
  };
  if (place.unavailable) return { ...off, available: false };
  let timer: Record<string, string>;
  try {
    timer = properties(
      await place.systemd("systemctl", [
        "show",
        `${TIMER}.timer`,
        "--timestamp=unix",
        "-p",
        "LoadState,ActiveState,UnitFileState,NextElapseUSecRealtime",
      ]),
    );
  } catch {
    return { ...off, available: false }; // no systemctl, or no user manager
  }
  if (timer.LoadState !== "loaded") return off;
  const service = properties(
    await place.systemd("systemctl", [
      "show",
      `${TIMER}.service`,
      "--timestamp=unix",
      "-p",
      "ActiveState,Result,ExecMainStatus,ExecMainStartTimestamp,ExecMainExitTimestamp",
    ]),
  );
  const running = service.ActiveState === "activating";
  const started = epoch(service.ExecMainStartTimestamp);
  let last: TimerStatus["last"] = null;
  if (started) {
    const ended = running ? null : epoch(service.ExecMainExitTimestamp);
    const ok = running || (service.Result === "success" && service.ExecMainStatus === "0");
    let lines: string[] = [];
    try {
      lines = (
        await place.systemd("journalctl", [
          "-u",
          `${TIMER}.service`,
          "--since",
          `@${started}`,
          "-o",
          "cat",
          "--no-pager",
        ])
      )
        .split("\n")
        .filter((line) => line.trim());
    } catch {
      // no journal to read: the run's outcome is still known
    }
    last = { started, ended, ok, made: madeIn(lines) };
    if (!ok) last.log = lines.filter((line) => !/^(Starting|Finished) /.test(line)).slice(-12);
  }
  return {
    available: true,
    on: timer.UnitFileState === "enabled" && timer.ActiveState === "active",
    at: units?.at ?? null,
    by,
    next: epoch(timer.NextElapseUSecRealtime),
    running,
    last,
  };
}

/** The days a run made, from its lines: "Making 2026-12-01…" followed by a source done. */
export function madeIn(lines: string[]): string[] {
  const made: string[] = [];
  let making: string | null = null;
  for (const line of lines) {
    const start = /^Making (\d{4}-\d{2}-\d{2})/.exec(line);
    if (start) making = start[1]!;
    else if (making && /: done in /.test(line) && !made.includes(making)) made.push(making);
  }
  return made;
}

/** `Key=value` lines (systemctl show). */
export function properties(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) found[line.slice(0, at)] = line.slice(at + 1);
  }
  return found;
}

/** "@1796191289" → 1796191289; empty or "n/a" → null. */
function epoch(value: string | undefined): number | null {
  const match = /^@(\d+)$/.exec(value ?? "");
  return match ? Number(match[1]) : null;
}

function describe({ agent, model, effort }: Writer): string {
  return [AGENTS[agent]?.().label ?? agent, model, effort && `effort ${effort}`].filter(Boolean).join(" · ");
}

/** What the service runs: the command line, its folder, and what it needs in its environment. */
export type DailyCommand = { exec: string[]; work: string; environment: string[] };

/**
 * digest's daily command (app/daily.ts) as the service runs it, on the data folder in use:
 * - from the checkout, with Node: the vite-plus shim when it's on PATH (it stays put when Node updates);
 * - installed, with the app's own Electron as Node (ELECTRON_RUN_AS_NODE) on the packed dist/app/daily.mjs.
 *   An AppImage runs from a folder mounted anew at each start: the service starts the AppImage file itself,
 *   which finds the command in its mount ($APPDIR).
 */
export function dailyCommand(env: Record<string, string | undefined> = process.env): DailyCommand {
  const data = [`DIGEST_DATA=${dataDir(env)}`];
  const work = dataDir(env);
  if (process.versions.electron) {
    const asNode = [...data, "ELECTRON_RUN_AS_NODE=1"];
    if (env.APPIMAGE) {
      const script = "import(process.env.APPDIR + '/resources/app.asar/dist/app/daily.mjs')";
      return { exec: [env.APPIMAGE, "-e", script], work, environment: asNode };
    }
    return { exec: [process.execPath, join(APP_DIR, "dist/app/daily.mjs")], work, environment: asNode };
  }
  const shim = join(homedir(), ".local/share/vite-plus/bin/node");
  const onPath = (env.PATH ?? "").split(":").some((folder) => folder === dirname(shim));
  return { exec: [onPath ? shim : process.execPath, join(APP_DIR, "app/daily.ts")], work, environment: data };
}
