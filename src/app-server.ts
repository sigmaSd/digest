// digest's local server, as `pnpm serve` (app/serve.ts) and the desktop app (shell/electron/main.ts) start
// it: the day pages, the chat (acp-chat, the archive's three read-only tools, saved as it goes), making
// missing days and syncing (src/jobs.ts), the daily timer (src/timer.ts) and its runs (src/daily-run.ts). Who
// may use it: src/site.ts. With "Open from your other devices" on (src/devices.ts), the same pages also on this
// computer's tailnet addresses, for the user's own devices.

import { chatServer, AGENTS } from "@sigmasd/acp-chat";
import { listen, type TailnetListener, type TailnetState, type TailscaleRunner } from "@sigmasd/tailnet";
import { mkdirSync, statSync } from "node:fs";
import type { Server } from "node:http";
import { agentSpecs } from "./agents.ts";
import { chatSetup } from "./chat-setup.ts";
import { readRun, runFile, runJobs } from "./daily-run.ts";
import { fullDays, unsyncedDays } from "./days.ts";
import { getMeta, openDb } from "./db.ts";
import { Jobs } from "./jobs.ts";
import { makeDay } from "./make-day.ts";
import { DEVICES_PORT, qrCode, readDevicesSetting, writeDevicesSetting } from "./devices.ts";
import { nodeHandler, serve } from "./node-http.ts";
import { dayOf } from "./pack.ts";
import { APP_DIR, dataPaths } from "./place.ts";
import { runSync, syncDetail, type SyncProgress } from "./run-sync.ts";
import { localToday, site, SYNC } from "./site.ts";
import { writer, type Writer } from "./summarise.ts";
import { dailyCommand, defaultPlace, installTimer, readUnits, removeTimer, timerStatus } from "./timer.ts";
import type { Update } from "./update.ts";

export type DigestServerOptions = {
  /** 0: a free one. */
  port: number;
  /** What the browser must hold (the cookie src/site.ts sets from ?token=, or the shell sets itself). */
  token: string;
  /** The data folder (src/place.ts dataDir()). */
  data: string;
  /** Who writes missing days (the rest: digest's defaults, src/summarise.ts). */
  asked?: Partial<Writer>;
  /** The app's version, shown next to its name (the desktop app). */
  version?: string;
  /** The desktop app's hands for a new version (shell/electron/updates.ts): with them, the pages offer it. */
  updates?: {
    /** Restart into the downloaded version. */
    install: () => void;
    /** Open the page to download it from (a .rpm or .deb). */
    download: () => void;
  };
  /** The tailnet listener's port (8731) and the `tailscale` command: tests change them. */
  tailnet?: { port?: number; run?: TailscaleRunner };
};

export type DigestServer = {
  port: number;
  origin: string;
  /** "Open from your other devices": on or not, and where. */
  devices: () => { on: boolean; url: string | null; error: string | null };
  /** A new version found (the pages show it in a bar under their header). */
  setUpdate: (update: Update) => void;
  close: () => void;
};

export async function startDigest(options: DigestServerOptions): Promise<DigestServer> {
  const paths = dataPaths(options.data);
  const { agent, model, effort } = writer(options.asked);
  mkdirSync(paths.chatWork, { recursive: true });
  mkdirSync(paths.digests, { recursive: true });

  const chat = chatServer({
    // looked for once, at start: a program installed later is found at the next start
    agents: agentSpecs(),
    cwd: paths.chatWork,
    setup: chatSetup(paths.db),
    // every chat saved as it goes, to reopen and go on with (the History in the panel)
    store: paths.chats,
  });

  // Making missing days: the archive (read here for which days it has, and by each job), two days at a time.
  const db = openDb(paths.db);
  // A job is a day to make, or "sync": the archive brought up to date, no AI (the page's Sync button).
  const jobs = new Jobs(async (date, progress, signal) => {
    // A day not over yet, only just over, or not wholly in the archive needs the archive's latest first.
    const end = date === SYNC ? 0 : dayOf(date).to;
    if (date === SYNC || end > Date.now() / 1000 - 6 * 3600 || end > (synced() ?? 0)) {
      const started = Date.now();
      const report = (state: "syncing" | "done", step?: SyncProgress) =>
        progress("sync", {
          label: "Sync",
          state,
          seconds: Math.round((Date.now() - started) / 1000),
          chars: 0,
          ...(step ? syncDetail(step) : {}),
        });
      report("syncing");
      // a step every page, a few a second: passed on at most twice a second (a retry always: it is
      // what the bar shows while the sync waits)
      let said = 0;
      await runSync(paths.db, signal, (step) => {
        if (!step.retry && Date.now() - said < 500) return;
        said = Date.now();
        report("syncing", step);
      });
      report("done");
      archived.at = 0;
    }
    if (date === SYNC) return;
    await makeDay({ date, agent, model, effort, db, out: paths.digests, root: APP_DIR, progress, signal });
  });
  let archived: { days: string[]; at: number } = { days: [], at: 0 };
  const archivedDays = () => {
    // a minute is fresh enough: a sync adds a day once a day
    if (Date.now() - archived.at > 60_000) {
      const counts = db
        .prepare(
          "SELECT date(created_utc, 'unixepoch', 'localtime') AS day, COUNT(*) AS posts FROM posts GROUP BY day",
        )
        .all() as { day: string; posts: number }[];
      archived = { days: fullDays(counts), at: Date.now() };
    }
    // and the days since the last sync, made after one
    const behind = unsyncedDays(synced(), localToday());
    return [...new Set([...archived.days, ...behind])].sort();
  };
  // the older of the sources' last syncs: the archive is as fresh as that
  const synced = () => {
    const times = ["hn", "localllama"].map((source) => Number(getMeta(db, `${source}:synced_at`) ?? 0));
    return Math.min(...times) || null;
  };
  // The daily run's jobs among these (src/daily-run.ts): its file read when it changed, and while a run is
  // under way (to see it stopped), every two seconds.
  const dailyFile = runFile(paths.db);
  let dailySeen = { changed: 0, ended: true };
  const readDaily = () => {
    const changed = statSync(dailyFile, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (changed === dailySeen.changed && dailySeen.ended) return;
    if (changed !== dailySeen.changed) archived.at = 0; // its sync may have finished a day
    const run = readRun(dailyFile);
    const shown = run ? runJobs(run) : [];
    const going = shown.some((job) => job.state === "queued" || job.state === "running");
    dailySeen = { changed, ended: !run || Boolean(run.ended) || !going };
    jobs.mirror(shown);
  };
  readDaily();
  const watching = setInterval(readDaily, 2000);
  watching.unref();
  const by = [AGENTS[agent]!().label, model, effort && `effort ${effort}`].filter(Boolean).join(" · ");
  const timerPlace = defaultPlace();
  let update: Update | null = null;
  const updates = options.updates;

  // "Open from your other devices": the listener while the setting is on
  let tailnet: TailnetListener | null = null;
  let tailnetState: TailnetState | null = null;
  const devicesState = () => {
    const url = tailnet ? (tailnetState?.url ?? null) : null;
    return {
      on: tailnet !== null,
      url,
      qr: url ? qrCode(url) : null,
      error: tailnet ? (tailnetState?.error ?? null) : null,
    };
  };
  const openToDevices = async (on: boolean) => {
    if (on && !tailnet) {
      tailnet = await listen(
        (req, res, device) => nodeHandler((request) => handler(request, { device: device.name }))(req, res),
        {
          port: options.tailnet?.port ?? DEVICES_PORT,
          app: "digest",
          onChange: (state) => (tailnetState = state),
          ...(options.tailnet?.run ? { run: options.tailnet.run } : {}),
        },
      );
    } else if (!on && tailnet) {
      tailnet.close();
      tailnet = null;
      tailnetState = null;
    }
  };

  let server: Server | null = null;
  const port = () => {
    const address = server?.address();
    return typeof address === "object" && address ? address.port : options.port;
  };
  const handler = site({
    folder: paths.digests,
    token: options.token,
    port,
    chat: (request) => chat.handle(request),
    jobs,
    archived: archivedDays,
    synced,
    by,
    ...(options.version ? { version: options.version } : {}),
    ...(updates
      ? {
          update: {
            current: () => update,
            take: () => (update?.ready ? updates.install() : updates.download()),
          },
        }
      : {}),
    // the daily timer, set from the page: as `pnpm timer` would (who writes, pinned there before, stays)
    timer: {
      status: () => timerStatus(timerPlace),
      set: async (on, at) => {
        if (!on) await removeTimer(timerPlace);
        else {
          const asked = readUnits(timerPlace)?.asked ?? {};
          const path = process.env.PATH ?? "/usr/bin:/bin";
          await installTimer(timerPlace, { ...dailyCommand(), path, at: at!, asked });
        }
        return timerStatus(timerPlace);
      },
    },
    devices: {
      state: devicesState,
      set: async (on) => {
        writeDevicesSetting(paths.settings, on);
        await openToDevices(on);
        return devicesState();
      },
    },
  });

  try {
    server = await serve(handler, "127.0.0.1", options.port);
  } catch (error) {
    clearInterval(watching);
    chat.close();
    db.close();
    throw error;
  }
  if (readDevicesSetting(paths.settings)) await openToDevices(true);
  return {
    port: port(),
    origin: `http://127.0.0.1:${port()}`,
    devices: devicesState,
    setUpdate(found) {
      update = found;
    },
    close() {
      clearInterval(watching);
      tailnet?.close();
      chat.close();
      server?.close();
      server?.closeAllConnections();
      db.close();
    },
  };
}
