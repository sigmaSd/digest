// The daily timer (src/timer.ts) and its routes (src/site.ts /api/timer): the units written, turning it on,
// moving it and off, and reading how its last run went. systemd is a fake that answers like the real one
// (`systemctl show --timestamp=unix`, the journal's lines); the units go to a throwaway folder, never
// ~/.config.

import { fileURLToPath } from "node:url";
import { existsSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";
import { site } from "../src/site.ts";
import {
  dailyCommand,
  installTimer,
  madeIn,
  readUnits,
  removeTimer,
  timerStatus,
  timerUnits,
  type Systemd,
  type TimerPlace,
  type TimerStatus,
} from "../src/timer.ts";

const units = join(
  fileURLToPath(new URL("..", import.meta.url)),
  `node_modules/.cache/digest-tests/timer-${process.env.VITEST_POOL_ID ?? "0"}`,
);
rmSync(units, { recursive: true, force: true });
const stamps = join(units, "stamps");
afterAll(() => rmSync(units, { recursive: true, force: true }));

/** A systemd that knows the timer once its files are there, and the last run given. */
function fakeSystemd(run: { service: string; journal: string } | null, calls: string[] = []): Systemd {
  return async (command, args) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (command === "journalctl") return run?.journal ?? "";
    if (args[0] !== "show") return "";
    const there = existsSync(join(units, "digest-daily.timer"));
    if (args[1] === "digest-daily.timer") {
      return there
        ? "LoadState=loaded\nActiveState=active\nUnitFileState=enabled\nNextElapseUSecRealtime=@1796277662\n"
        : "LoadState=not-found\nActiveState=inactive\nUnitFileState=\nNextElapseUSecRealtime=\n";
    }
    return (
      run?.service ??
      "ActiveState=inactive\nResult=success\nExecMainStatus=0\nExecMainStartTimestamp=\nExecMainExitTimestamp=\n"
    );
  };
}

const JOURNAL = `Starting digest-daily.service - digest: sync and make the missing daily digests...
Syncing the archive…
Making 2026-11-25…
  Hacker News: done in 66s by Codex · gpt-6.2-sol · effort high
  r/LocalLLaMA: done in 84s by Codex · gpt-6.2-sol · effort high
Making 2026-11-26…
  r/LocalLLaMA: Codex couldn't answer
  Hacker News: Codex couldn't answer
Done in 600s.
Finished digest-daily.service - digest: sync and make the missing daily digests.
`;

test("timer: the units run digest's daily command every morning, with only what was pinned", () => {
  const { service, timer } = timerUnits({
    exec: ["/opt/Digest/digest", "-e", "import('/x/daily.mjs')"],
    work: "/home/me/.local/share/digest",
    at: "6:30",
    environment: ["PATH=/usr/bin", 'DIGEST_MODEL=a "quoted" one'],
  });
  expect(service).toContain(`ExecStart=/opt/Digest/digest -e "import('/x/daily.mjs')"`);
  expect(service).toContain("WorkingDirectory=/home/me/.local/share/digest");
  expect(service).toContain("Environment=PATH=/usr/bin");
  expect(service).toContain('Environment="DIGEST_MODEL=a \\"quoted\\" one"');
  expect(timer).toContain("OnCalendar=*-*-* 06:30:00");
  expect(timer).toContain("Persistent=true");
});

test("timer: on, moved (keeping who writes), then off", async () => {
  const calls: string[] = [];
  const place: TimerPlace = { units, stamps, systemd: fakeSystemd(null, calls) };
  const where = {
    exec: ["/usr/bin/node", "/home/me/digest/app/daily.ts"],
    work: "/w",
    environment: [],
    path: "/usr/bin",
  };
  expect((await timerStatus(place)).on).toBe(false);

  await installTimer(place, { ...where, at: "07:00", asked: { agent: "claude", model: "sonnet" } });
  expect(calls).toContain("systemctl enable --now digest-daily.timer");
  expect(readUnits(place)).toEqual({ at: "07:00", asked: { agent: "claude", model: "sonnet" } });
  const on = await timerStatus(place);
  expect(on).toMatchObject({
    available: true,
    on: true,
    at: "07:00",
    next: 1796277662,
    running: false,
    last: null,
  });
  expect(on.by).toBe("Claude · sonnet");

  await installTimer(place, { ...where, at: "06:15", asked: readUnits(place)!.asked });
  expect(readUnits(place)).toEqual({ at: "06:15", asked: { agent: "claude", model: "sonnet" } });
  // as if it had just run, so systemd doesn't run it at once for a time gone by today
  const stamp = statSync(join(stamps, "stamp-digest-daily.timer")).mtimeMs;
  expect(Date.now() - stamp).toBeLessThan(10_000);
  await expect(installTimer(place, { ...where, at: "25:00" })).rejects.toThrow("Not a time");

  await removeTimer(place);
  expect(existsSync(join(units, "digest-daily.service"))).toBe(false);
  expect(calls).toContain("systemctl disable --now digest-daily.timer");
  expect(await timerStatus(place)).toMatchObject({ available: true, on: false, at: null });
});

test("timer: the last run, from systemd and its lines in the journal", async () => {
  await installTimer(
    { units, stamps, systemd: fakeSystemd(null) },
    {
      exec: ["/usr/bin/node", "/r/app/daily.ts"],
      work: "/w",
      environment: [],
      path: "/usr/bin",
      at: "07:00",
    },
  );
  const ok = await timerStatus({
    units,
    stamps,
    systemd: fakeSystemd({
      service:
        "ActiveState=inactive\nResult=success\nExecMainStatus=0\nExecMainStartTimestamp=@1796191289\nExecMainExitTimestamp=@1796191889\n",
      journal: JOURNAL,
    }),
  });
  expect(ok.last).toEqual({ started: 1796191289, ended: 1796191889, ok: true, made: ["2026-11-25"] });
  expect(ok.by).toBe("Codex · gpt-6.2-sol · effort high");

  const failed = await timerStatus({
    units,
    stamps,
    systemd: fakeSystemd({
      service:
        "ActiveState=failed\nResult=exit-code\nExecMainStatus=1\nExecMainStartTimestamp=@1796191289\nExecMainExitTimestamp=@1796191889\n",
      journal: JOURNAL,
    }),
  });
  expect(failed.last?.ok).toBe(false);
  expect(failed.last?.log?.at(-1)).toBe("Done in 600s.");
  expect(failed.last?.log?.[0]).toBe("Syncing the archive…");

  const running = await timerStatus({
    units,
    stamps,
    systemd: fakeSystemd({
      service:
        "ActiveState=activating\nResult=success\nExecMainStatus=0\nExecMainStartTimestamp=@1796191289\nExecMainExitTimestamp=\n",
      journal: "Syncing the archive…\n",
    }),
  });
  expect(running).toMatchObject({
    running: true,
    last: { started: 1796191289, ended: null, ok: true, made: [] },
  });

  const none = await timerStatus({
    units,
    stamps,
    systemd: async () => {
      throw new Error("Failed to connect to bus");
    },
  });
  expect(none.available).toBe(false);
  expect(madeIn(["Making 2026-12-01…", "  Hacker News: done in 3s by x"])).toEqual(["2026-12-01"]);
});

test("site: /api/timer reads the timer and sets it, only as asked", async () => {
  const token = "0123456789abcdef0123456789abcdef";
  let state: TimerStatus = {
    available: true,
    on: false,
    at: null,
    by: "Codex",
    next: null,
    running: false,
    last: null,
  };
  const asked: string[] = [];
  const handle = site({
    folder: units,
    token,
    port: 8730,
    chat: async () => null,
    timer: {
      status: async () => state,
      set: async (on, at) => {
        asked.push(on ? `on ${at}` : "off");
        state = { ...state, on, at: at ?? null };
        return state;
      },
    },
  });
  const call = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
    handle(
      new Request("http://127.0.0.1:8730/api/timer", {
        method,
        headers: {
          host: "127.0.0.1:8730",
          cookie: `digest-token=${token}`,
          "content-type": "application/json",
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  expect(await (await call("GET")).json()).toMatchObject({ on: false });
  expect((await call("POST", { on: true, at: "7am" })).status).toBe(400);
  expect((await call("POST", { on: true })).status).toBe(400);
  expect((await call("POST", { on: true, at: "07:00" }, { origin: "http://evil.example" })).status).toBe(403);
  expect((await call("POST", { on: true, at: "07:00" }, { cookie: "" })).status).toBe(403);
  expect(await (await call("POST", { on: true, at: "06:45" })).json()).toMatchObject({
    on: true,
    at: "06:45",
  });
  expect(await (await call("POST", { on: false })).json()).toMatchObject({ on: false });
  expect(asked).toEqual(["on 06:45", "off"]);

  const without = site({ folder: units, token, port: 8730, chat: async () => null });
  const response = await without(
    new Request("http://127.0.0.1:8730/api/timer", {
      headers: { host: "127.0.0.1:8730", cookie: `digest-token=${token}` },
    }),
  );
  expect(response.status).toBe(404);
});

test("timer: the daily command from the checkout is Node on app/daily.ts, on the data folder in use", () => {
  const command = dailyCommand({ PATH: "/usr/bin", DIGEST_DATA: "/somewhere/data" });
  expect(command.exec.at(-1)).toMatch(/app[\\/]daily\.ts$/);
  expect(command.work).toBe("/somewhere/data");
  expect(command.environment).toEqual(["DIGEST_DATA=/somewhere/data"]);
});

test("timer: not offered where there are no systemd user timers (Windows, macOS)", async () => {
  const status = await timerStatus({ units, stamps, systemd: fakeSystemd(null), unavailable: true });
  expect(status).toMatchObject({ available: false, on: false });
});
