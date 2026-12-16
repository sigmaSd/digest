// "Open from your other devices": digest's window also served to the user's phone and laptops, over Tailscale,
// by the PC that keeps the archive (docs/plans/phone.md). Off by default; turned on from the window, it's kept
// in the data folder's settings.json and the app server (src/app-server.ts) adds @sigmasd/tailnet's listener on
// this computer's tailnet addresses, port 8731, beside its own on 127.0.0.1. Only the user's own devices get
// in (the package checks the peer, the Host and where writes come from), with no token: src/site.ts serves
// them the same pages, except what stays the desktop's (the daily timer, the app's updates, this setting).
//
// The window gets the setting as a button in its header (DEVICES_SCRIPT, added to every page served on
// 127.0.0.1 like the update bar, so pages made before it have it too): the switch, the address to open and its
// QR code for the phone's camera.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { renderSVG } from "uqr";

/** The tailnet listener's port: fixed, so the address saved on the phone keeps working (`serve`'s is 8730). */
export const DEVICES_PORT = 8731;

/** How the setting stands, as GET /api/devices answers it. */
export type DevicesState = {
  on: boolean;
  /** The address to open on another device, once listening. */
  url: string | null;
  /** Its QR code (SVG), with it. */
  qr: string | null;
  /** Why it isn't listening: no Tailscale, the port taken… (it tries again every minute). */
  error: string | null;
};

/** The settings file's say (false when there's none, or it can't be read). */
export function readDevicesSetting(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as { otherDevices?: unknown }).otherDevices === true;
  } catch {
    return false;
  }
}

export function writeDevicesSetting(file: string, on: boolean): void {
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    // none yet
  }
  writeFileSync(file, `${JSON.stringify({ ...settings, otherDevices: on }, null, 2)}\n`);
}

/** The address as a QR code: dark modules on white, whatever the page's theme (cameras want that). */
export function qrCode(url: string): string {
  return renderSVG(url, { border: 2, whiteColor: "#fff", blackColor: "#000" });
}

/**
 * The pages on a phone (360-400 px): the header's buttons wrap instead of running off the screen, and the
 * devices popover stays within it. Added to every page served (src/site.ts), so days made before have it too.
 */
const PHONE_STYLE = `<style>
@media (max-width: 40rem) {
  .actions { flex-wrap: wrap; row-gap: .4rem; }
  .bar { padding-top: .35rem; padding-bottom: .35rem; }
  .devices-pop { position: fixed; left: 8px; right: 8px; top: 3.2rem; width: auto; }
  .devices span { display: none; }
}
</style>`;

export function withPhoneLayout(html: string): string {
  return html.includes("</head>") ? html.replace("</head>", `${PHONE_STYLE}</head>`) : PHONE_STYLE + html;
}

/** Adds the setting's button to a page the window shows (src/site.ts, 127.0.0.1 only). */
export function withDevices(html: string): string {
  const tag = '<script src="/devices.js" defer></script>';
  return html.includes("</body>") ? html.replace("</body>", `${tag}</body>`) : html + tag;
}

/** The pages' part: a button by the header's actions, and its popover. */
export const DEVICES_SCRIPT = `(() => {
const actions = document.querySelector("header.top .actions");
if (!actions) return;
const style = document.createElement("style");
style.textContent = \`
.devices-box { position: relative; }
.devices { display: inline-flex; align-items: center; gap: .35rem; font: inherit; font-size: .85rem;
  padding: .3rem .6rem; border-radius: 8px; border: 1px solid var(--line, #ddd); background: none;
  color: var(--muted, inherit); cursor: pointer; }
.devices svg { width: 1rem; height: 1rem; fill: none; stroke: currentColor; stroke-width: 2; }
.devices.on { color: var(--accent, #b4441b); border-color: var(--accent, #b4441b); }
.devices-pop { position: absolute; right: 0; top: calc(100% + .4rem); z-index: 30; width: min(22rem, 90vw);
  padding: .8rem .9rem; font-size: .85rem; background: var(--surface, #fff); color: var(--text, inherit);
  border: 1px solid var(--line, #ddd); border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.15); }
.devices-pop p { margin: 0 0 .5rem; }
.devices-pop label { display: flex; gap: .5rem; align-items: center; font-weight: 600; margin-bottom: .5rem; }
.devices-pop .small { color: var(--muted, inherit); font-size: .8rem; }
.devices-pop a { word-break: break-all; }
.devices-pop .qr { display: block; width: 10rem; height: 10rem; margin: .4rem auto; }
.devices-pop .qr svg { width: 100%; height: 100%; }
.devices-pop .bad { color: #b3261e; }
\`;
document.head.append(style);
const box = document.createElement("div");
box.className = "devices-box";
box.innerHTML = '<button class="devices" type="button" aria-expanded="false" title="Open digest from your other devices">' +
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg>' +
  '<span>Devices</span></button><div class="devices-pop" role="dialog" aria-label="Your other devices" hidden></div>';
const daily = actions.querySelector(".daily-box");
if (daily) daily.after(box); else actions.prepend(box);
const button = box.querySelector(".devices");
const pop = box.querySelector(".devices-pop");
let state = null;
let busy = false;
let problem = "";
function draw() {
  button.classList.toggle("on", Boolean(state && state.on));
  if (pop.hidden || !state) return;
  pop.replaceChildren();
  const label = document.createElement("label");
  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.checked = state.on;
  toggle.disabled = busy;
  toggle.addEventListener("change", () => set(toggle.checked));
  label.append(toggle, "Open from your other devices");
  const about = document.createElement("p");
  about.className = "small";
  about.textContent = "Your phone and laptops open this window in their browser, over Tailscale: only your own devices " +
    "(the same Tailscale account), no password. The daily timer and updates stay here.";
  pop.append(label, about);
  if (state.on && state.url) {
    const where = document.createElement("p");
    const link = document.createElement("a");
    link.href = state.url; link.textContent = state.url; link.target = "_blank"; link.rel = "noreferrer";
    where.append("Open ", link, " on the phone, or scan:");
    const qr = document.createElement("span");
    qr.className = "qr";
    qr.innerHTML = state.qr || "";
    pop.append(where, qr);
  } else if (state.on) {
    const wait = document.createElement("p");
    wait.className = "bad";
    wait.textContent = state.error ? "Not reachable yet: " + state.error + ". It tries again every minute." : "Starting…";
    pop.append(wait);
  }
  if (problem) {
    const bad = document.createElement("p");
    bad.className = "bad";
    bad.textContent = problem;
    pop.append(bad);
  }
}
function load() {
  return fetch("/api/devices", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((s) => {
    if (!s) return;
    state = s;
    box.hidden = false;
    draw();
  }).catch(() => {});
}
async function set(on) {
  busy = true; problem = ""; draw();
  try {
    const response = await fetch("/api/devices", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ on }) });
    if (!response.ok) throw new Error((await response.text()).trim());
    state = await response.json();
  } catch (error) { problem = String(error.message || error); }
  busy = false;
  draw();
  // the address comes once listening
  if (state && state.on && !state.url) setTimeout(load, 1500);
}
function open(yes) {
  pop.hidden = !yes;
  button.setAttribute("aria-expanded", String(yes));
  if (yes) { draw(); load(); }
}
box.hidden = true;
button.addEventListener("click", () => open(pop.hidden));
document.addEventListener("click", (event) => { if (!pop.hidden && !event.composedPath().includes(box)) open(false); });
load();
})();
`;
