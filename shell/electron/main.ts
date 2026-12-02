// digest as a desktop app. The main process runs digest's local server (src/app-server.ts: the day pages,
// the chat, making days, syncing, the daily timer) on a free port of 127.0.0.1, and its one window shows it.
// Only that window gets in: the server's token is set as a cookie in the window's session here, never in an
// address. All the Electron code is in this folder; the rest of digest doesn't know it's there (`pnpm serve`
// runs the same server for a browser tab).
//
//   --dev        also print a link that opens the page in a normal browser (testing)
//   --no-window  start without the window (testing, screenshots; stop it with Ctrl+C)
// DIGEST_DATA moves the data (the archive, the digests, the chats: src/place.ts); DIGEST_USERDATA moves
// Electron's own files (the window's place, journal.log). Tests and screenshots set both.

import { app, type BrowserWindow, dialog, Menu, Notification, session, shell } from "electron";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { startDigest } from "../../src/app-server.ts";
import { APP_DIR, dataDir } from "../../src/place.ts";
import { appMenu } from "./menu.ts";
import { DOWNLOADS, installNow, watchUpdates } from "./updates.ts";
import { openWindow } from "./windows.ts";

const DEV = process.argv.includes("--dev");
const NO_WINDOW = process.argv.includes("--no-window");
const ICON = join(APP_DIR, "app", "icon.png");

if (process.env.DIGEST_USERDATA) app.setPath("userData", process.env.DIGEST_USERDATA);
// Chromium's own log lines: only fatal ones in the package (on GNOME's Wayland it writes one every few frames)
if (app.isPackaged) app.commandLine.appendSwitch("log-level", "3");

let mainWindow: BrowserWindow | null = null;
let quitting = false;

/**
 * The main process's output, kept for when something goes wrong (userData/journal.log, restarted past 5 MB):
 * a desktop app's stderr goes nowhere anyone looks. Still printed too, from a terminal.
 */
function journal() {
  const path = join(app.getPath("userData"), "journal.log");
  let big = false;
  try {
    big = statSync(path).size > 5_000_000;
  } catch {
    // none yet
  }
  mkdirSync(app.getPath("userData"), { recursive: true });
  const out = createWriteStream(path, { flags: big ? "w" : "a" });
  out.write(`\n--- ${new Date().toISOString()} digest ${app.getVersion()}\n`);
  for (const level of ["log", "warn", "error"] as const) {
    const print = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      out.write(`${args.map((a) => (a instanceof Error ? (a.stack ?? a.message) : String(a))).join(" ")}\n`);
      print(...args);
    };
  }
}

/**
 * The agents (claude-agent-acp, codex-acp, opencode) are found on PATH, and an app started from the desktop's
 * menu has the session's PATH, without what the user's shell adds (npm's global folder, ~/.local/bin…). Their
 * login shell says what it is; its folders go first. A shell that doesn't answer in a few seconds changes
 * nothing.
 */
function userPath(): Promise<void> {
  const login = process.env.SHELL || "/bin/sh";
  return new Promise((resolve) => {
    execFile(login, ["-ilc", "printenv PATH"], { timeout: 5000 }, (error, stdout) => {
      const said = error ? "" : (stdout.trim().split("\n").at(-1) ?? "");
      if (said.includes("/")) {
        const have = (process.env.PATH ?? "").split(":");
        process.env.PATH = [...new Set([...said.split(":"), ...have])].filter(Boolean).join(":");
      }
      resolve();
    });
  });
}

/** A new version: installed by itself (AppImage) when digest closes, or for a .rpm/.deb, its download page. */
function tell(title: string, body: string, click: () => void) {
  if (!Notification.isSupported()) return;
  const note = new Notification({ title, body, icon: ICON });
  note.on("click", click);
  note.show();
}

function createWindow(origin: string) {
  const win = openWindow(origin, ICON); // windows.ts: our own title bar, locked down, remembered place
  win.on("closed", () => {
    mainWindow = null;
    if (!quitting) app.quit();
  });
  return win;
}

async function main() {
  journal();
  Menu.setApplicationMenu(appMenu());
  const ses = session.defaultSession;
  // the copy buttons write to the clipboard; nothing else is asked for
  const allowed = new Set(["clipboard-sanitized-write"]);
  ses.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  await userPath();
  const token = randomBytes(16).toString("hex");
  const server = await startDigest({ port: 0, token, data: dataDir(), version: app.getVersion() });
  await ses.cookies.set({
    url: server.origin,
    name: "digest-token",
    value: token,
    httpOnly: true,
    sameSite: "strict",
  });
  console.log(`digest ${app.getVersion()}: data in ${dataDir()}`);

  watchUpdates(
    (version) =>
      tell(
        `digest ${version} is ready`,
        "It's installed when you close digest. Click to restart now.",
        installNow,
      ),
    (version) =>
      tell(
        `digest ${version} is out`,
        "Click to open its download page.",
        () => void shell.openExternal(DOWNLOADS),
      ),
  );

  app.on("before-quit", () => {
    quitting = true;
    server.close();
  });
  app.on("second-instance", () => {
    if (!mainWindow) mainWindow = createWindow(server.origin);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  if (DEV) console.log(`digest: ${server.origin}/?token=${token}`);
  if (!NO_WINDOW) mainWindow = createWindow(server.origin);
}

// one digest: a second launch brings the first forward
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("window-all-closed", () => {
    if (!NO_WINDOW) app.quit();
  });
  app
    .whenReady()
    .then(main)
    .catch((e: Error) => {
      console.error(e);
      dialog.showErrorBox("digest", `digest could not start: ${e.message}`);
      app.quit();
    });
}
