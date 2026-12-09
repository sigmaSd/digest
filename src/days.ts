// Which days have a digest, for moving between them: each day's page loads `../days.js` (the list, as a
// script, since a page opened from disk can't list its folder or fetch a file), and data/digests/index.html
// opens the latest day. app/digest.ts rewrites both after making a page; the local server (app/serve.ts)
// makes days.js on each request instead. A day made before it was over ("today so far") is partial: its
// folder has a partial.json, and the daily run makes it again once the day is over.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The days in `folder` that have a page, oldest first. */
export function listDays(folder: string): string[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return []; // no digest yet
  }
  return names.filter((name) => DATE.test(name) && existsSync(join(folder, name, "index.html"))).sort();
}

/** The days in `folder` made before they were over, with when (epoch seconds). */
export function partialDays(folder: string): Record<string, number> {
  const partial: Record<string, number> = {};
  for (const day of listDays(folder)) {
    try {
      const { asOf } = JSON.parse(readFileSync(join(folder, day, "partial.json"), "utf8")) as {
        asOf?: number;
      };
      if (typeof asOf === "number") partial[day] = asOf;
    } catch {
      // a whole day
    }
  }
  return partial;
}

/** The list as the script each page loads (with the partial days, and when each was made). */
export function daysScript(days: string[], partial: Record<string, number> = {}): string {
  return `window.DIGEST_DAYS = ${JSON.stringify(days)};\nwindow.DIGEST_PARTIAL = ${JSON.stringify(partial)};\n`;
}

/** data/digests/index.html: opens the latest day, or lists them when script is off. */
export function landingPage(days: string[]): string {
  const latest = days.at(-1);
  const links = [...days]
    .reverse()
    .map((day) => `<li><a href="${day}/index.html">${day}</a></li>`)
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Digest</title>
${latest ? `<script>location.replace(${JSON.stringify(`${latest}/index.html`)} + location.hash);</script>` : ""}
<style>body { font: 15px/1.5 system-ui, sans-serif; margin: 2rem 16px; }</style>
</head>
<body>
<h1>Digest</h1>
${links ? `<ul>${links}</ul>` : "<p>No digest yet: run <code>pnpm digest</code>.</p>"}
</body>
</html>
`;
}

/** Rewrites days.js and index.html in `folder`. */
export function writeDayIndex(folder: string): void {
  const days = listDays(folder);
  writeFileSync(join(folder, "days.js"), daysScript(days, partialDays(folder)));
  writeFileSync(join(folder, "index.html"), landingPage(days));
}

/**
 * The days the archive really has, from its post count per day: at least 30% of the busiest day's. The rest
 * are older posts pulled in because a newer comment points at them, and the half day a first sync started in.
 */
export function fullDays(counts: { day: string; posts: number }[]): string[] {
  const most = Math.max(0, ...counts.map((count) => count.posts));
  return counts
    .filter((count) => count.posts >= most * 0.3)
    .map((count) => count.day)
    .sort();
}

/**
 * The days over that the archive doesn't wholly have yet, from the one its last sync was in (`synced`, epoch
 * seconds) to the day before `today`: fullDays leaves out that sync's half day, and later ones have nothing yet.
 * They can be made all the same, the archive synced first.
 */
export function unsyncedDays(synced: number | null, today: string): string[] {
  if (!synced) return [];
  const days: string[] = [];
  const at = new Date(synced * 1000);
  for (let n = 0; ; n++) {
    const day = new Date(at.getFullYear(), at.getMonth(), at.getDate() + n);
    const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()]
      .map((part) => String(part).padStart(2, "0"))
      .join("-");
    if (date >= today) return days;
    days.push(date);
  }
}
