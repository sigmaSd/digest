// A new version of the desktop app, as its window shows it: a bar under the header, "digest 0.2.0 is ready —
// Restart now" (the AppImage, Windows, macOS: downloaded and verified, it installs itself when digest closes)
// or "digest 0.2.0 is out — Download" (a .rpm or .deb: the package manager installs it). The shell
// (shell/electron/updates.ts) finds it; the server (src/site.ts) answers /api/update and adds update.js to
// every page it serves, so day pages made before this existed show it too. A browser tab (`pnpm serve`) never
// gets either.

export type Update = {
  version: string;
  /** Downloaded and verified: restarting installs it. Otherwise only published (downloaded by hand). */
  ready: boolean;
};

/** The pages' part: asks /api/update now and then, and shows what it says. */
export const UPDATE_SCRIPT = `(() => {
const style = document.createElement("style");
style.textContent = \`
.update { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .7rem; margin: 0 auto .55rem;
  padding: .45rem .75rem; font-size: .84rem; background: var(--accent-soft, #f5e4da); color: var(--text, inherit);
  border: 1px solid var(--accent, #b4441b); border-radius: 10px; user-select: none; }
.update-box { max-width: 68rem; margin: 0 auto; padding: 0 16px; }
.update strong { font-weight: 600; }
.update .go { font: inherit; font-size: .8rem; padding: .25rem .75rem; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--accent, #b4441b); color: var(--surface, #fff); background: var(--accent, #b4441b);
  font-weight: 600; }
.update .go:disabled { opacity: .6; cursor: default; }
.update .later { border: 0; background: none; color: var(--muted, inherit); font-size: 1.1rem; line-height: 1;
  padding: 0 .2rem; margin-left: auto; cursor: pointer; }
\`;
document.head.append(style);
const box = document.createElement("div");
box.className = "update-box";
box.setAttribute("aria-live", "polite");
box.hidden = true;
const top = document.querySelector("header.top");
if (top) top.append(box); else document.body.prepend(box);
let shown = "";
let dismissed = "";
function show(update) {
  const key = update ? update.version + (update.ready ? "+" : "") : "";
  if (key === shown) return;
  shown = key;
  box.hidden = !update || dismissed === key;
  if (!update) { box.replaceChildren(); return; }
  const bar = document.createElement("div");
  bar.className = "update";
  const what = document.createElement("span");
  const name = document.createElement("strong");
  name.textContent = "digest " + update.version;
  what.append(name, update.ready ? " is ready: it's installed when you close digest." : " is out.");
  const go = document.createElement("button");
  go.type = "button";
  go.className = "go";
  go.textContent = update.ready ? "Restart now" : "Download";
  go.addEventListener("click", async () => {
    go.disabled = true;
    try { await fetch("/api/update", { method: "POST" }); } catch {}
    go.disabled = false;
  });
  const later = document.createElement("button");
  later.type = "button";
  later.className = "later";
  later.title = "Not now";
  later.setAttribute("aria-label", "Not now");
  later.textContent = "×";
  later.addEventListener("click", () => { dismissed = key; box.hidden = true; });
  bar.append(what, go, later);
  box.replaceChildren(bar);
}
function ask() {
  fetch("/api/update", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((update) => show(update && update.version ? update : null))
    .catch(() => {});
}
ask();
setInterval(ask, 600000);
addEventListener("focus", ask);
})();
`;

/** A page as served with the bar: update.js loaded at the end of its body. */
export function withUpdates(html: string): string {
  const tag = '<script src="/update.js"></script>';
  const end = html.lastIndexOf("</body>");
  return end === -1 ? html + tag : html.slice(0, end) + tag + "\n" + html.slice(end);
}
