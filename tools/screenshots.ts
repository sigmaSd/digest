// Screenshots of digest's window, for the README and the release notes: Electron offscreen (no window
// shown), light and dark, at 2× for sharp text, as the desktop app draws its page (html.desktop: Electron's
// user agent). The app runs on sample data — a copy of a few day pages in a scratch folder, started with
// `--dev --no-window` — and this opens its pages with the printed link:
//
//   DIGEST_DATA=<scratch>/data DIGEST_USERDATA=<scratch>/userdata electron . --dev --no-window
//   electron tools/screenshots.ts '<link with ?token=…>' docs/releases/images
//
// Only the page is captured, not the window's buttons drawn over its header. JPEGs at first; convert them
// (`magick x.jpg -quality 82 x.webp`) before committing. Edit SHOTS for the release at hand. It also prints the
// header bar's height, which shell/electron/windows.ts TOPBAR_HEIGHT must match.
// No top-level await before app is ready: Electron's ESM entry would hang (app.whenReady().then(main)).

import { app, BrowserWindow, nativeTheme } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { qrCode } from "../src/devices.ts";

type Shot = {
  /** File name, without extension. */
  name: string;
  /** The page, on the app's origin. */
  path: string;
  theme: "light" | "dark";
  /** A script run in the page first (open the calendar…). */
  before?: string;
};

const DAY = "2026-12-08";
// a made-up computer on a made-up tailnet: never the real address
const ADDRESS = "http://home-pc.tail1a2b3.ts.net:8731/";
const SHOTS: Shot[] = [
  {
    // "Open from your other devices" turned on (src/devices.ts), with /api/devices answering ADDRESS
    name: "0.1.7-devices",
    path: `/${DAY}/index.html#hn`,
    theme: "light",
    before: `{
      const state = ${JSON.stringify({ on: true, url: ADDRESS, qr: qrCode(ADDRESS), error: null })};
      const real = window.fetch;
      window.fetch = (url, init) =>
        String(url).includes("/api/devices") ? Promise.resolve(new Response(JSON.stringify(state))) : real(url, init);
      document.querySelector(".devices").click();
    }`,
  },
];
const WIDTH = 1280;
const HEIGHT = 820;
const ZOOM = 2; // the page laid out at WIDTH×HEIGHT CSS px, captured at ZOOM×

const [link, out = "docs/releases/images"] = process.argv.slice(2);
if (!link?.includes("?token=")) {
  console.error("usage: electron tools/screenshots.ts '<link printed by --dev>' [out-dir]");
  process.exit(2);
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  mkdirSync(out, { recursive: true });
  const win = new BrowserWindow({
    show: false,
    width: WIDTH * ZOOM,
    height: HEIGHT * ZOOM,
    webPreferences: { offscreen: true, zoomFactor: ZOOM, sandbox: true, contextIsolation: true },
  });
  win.setContentSize(WIDTH * ZOOM, HEIGHT * ZOOM); // the constructor clamps the size to the screen's
  await win.loadURL(link!); // the ?token= becomes the server's cookie in this session
  const origin = new URL(link!).origin;
  for (const shot of SHOTS) {
    nativeTheme.themeSource = shot.theme; // the page's prefers-color-scheme
    await win.loadURL("about:blank"); // a fresh page each time (the same page with another #hash wouldn't load)
    await win.loadURL(new URL(shot.path, origin).href);
    await sleep(1500); // the days, the timer and the transitions settled
    if (shot.before) {
      await win.webContents.executeJavaScript(shot.before);
      await sleep(1200);
    }
    const bar = await win.webContents.executeJavaScript(
      `document.querySelector(".bar").getBoundingClientRect().height`,
    );
    const image = await win.webContents.capturePage();
    const file = join(out, `${shot.name}.jpg`);
    writeFileSync(file, image.toJPEG(90));
    console.log(`${file} (header bar ${bar} px)`);
  }
  app.quit();
}

app
  .whenReady()
  .then(main)
  .catch((error: Error) => {
    console.error(error);
    app.exit(1);
  });
