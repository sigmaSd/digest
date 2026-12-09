// One self-contained HTML page per day: no network, no fonts to fetch, a little script for the source tabs
// and the "copy ref" buttons. Built to be scanned: each source is a tab, opening with a few one-line
// highlights, then cards (a headline, one sentence, the main thread's numbers) with the detail and the
// thread list behind "More".
//
// Everything factual on it (titles, points, comment counts, links, comment excerpts) comes from the
// archive; only the sentences are the model's, and each of their citations links to the thread or comment
// it names, with the comment's start as its tooltip.

import type { Candidate, PackedComment, Thread } from "./pack.ts";
import { mask } from "./profanity.ts";
import { splitCitations, type Item, type Summary } from "./summary.ts";

export type SourcePage = {
  name: string;
  label: string;
  /** Every thread of the day, most active first. */
  threads: Thread[];
  /** The ones the model saw, with their comments. */
  candidates: Candidate[];
  summary: Summary | null;
  /** Why there is no summary, when there isn't one. */
  error?: string;
  /** Refs the summary used that weren't in the pack. */
  unknown: string[];
  /** Threads the summary covers (post refs). */
  covered: Set<string>;
  agent: string;
  /** Caveats about the data, shown under the source's summary. */
  notes: string[];
};

/** `partial`: made before the day was over, from what the archive had by `generated`. */
export type Page = { date: string; generated: number; sources: SourcePage[]; partial?: boolean };

/** How many threads the "not in the digest" list shows before "and N more". */
const LEFT_OUT = 60;

const number = new Intl.NumberFormat("en");

export function renderPage(page: Page): string {
  const day = new Date(`${page.date}T12:00:00`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const generated = new Date(page.generated * 1000).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const tabs = page.sources
    .map(
      (source, index) =>
        `<a class="tab" href="#${escape(source.name)}" data-tab="${escape(source.name)}"${index === 0 ? ' aria-current="page"' : ""}>${escape(source.label)}</a>`,
    )
    .join("");
  // What a chat about the whole day starts from: the day and its highlights.
  const dayContext = [
    `They're reading the digest for ${page.date} (${day}): ${page.sources.map((source) => source.label).join(" and ")}.`,
    ...page.sources
      .filter((source) => source.summary)
      .map(
        (source) =>
          `${source.label} highlights:\n${source.summary!.highlights.map((line) => `- ${mask(line)}`).join("\n")}`,
      ),
  ].join("\n\n");
  return `<!doctype html>
<html lang="en" data-date="${escape(page.date)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Digest · ${escape(page.date)}</title>
<style>${STYLE}</style>
</head>
<body>
<header class="top">
  <div class="wrap bar">
    <div class="when">
      <h1>Digest</h1>
      <nav class="days" aria-label="Days">
        <a class="step" data-step="prev" title="Previous day (←)" aria-label="Previous day" hidden>‹</a>
        <button class="pick" type="button" aria-expanded="false" title="Pick a day">${escape(day)}</button>
        <a class="step" data-step="next" title="Next day (→)" aria-label="Next day" hidden>›</a>
        <div class="calendar" role="dialog" aria-label="Pick a day" hidden></div>
      </nav>
      <button class="to-today" type="button" title="Go to today" hidden>Today</button>
    </div>
    <div class="actions">
      <nav class="tabs">${tabs}</nav>
      <div class="daily-box">
        <button class="daily" type="button" aria-expanded="false" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><span>Daily</span></button>
        <div class="daily-pop" role="dialog" aria-label="The morning run" hidden></div>
      </div>
      <button class="sync" type="button" title="Fetch the new posts and comments now (no AI)" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5"/></svg>Sync</button>
      <button class="ask-day" type="button" data-context="${escape(dayContext)}" hidden>Chat</button>
    </div>
  </div>
  <div class="wrap jobs" aria-live="polite" hidden></div>
</header>
<main class="wrap">
${
  page.partial
    ? `<p class="partial">So far: this digest covers ${escape(day)} up to ${escape(new Date(page.generated * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }))}, and the points and comments of recent posts were still coming in. <button class="remake" type="button" data-date="${escape(page.date)}" hidden>Make it again</button></p>`
    : ""
}
${
  page.sources.length === 0
    ? WELCOME
    : `${page.sources.map((source) => renderSource(source, page.date)).join("\n")}
<footer>Made ${escape(generated)} from the local archive. Threads are chosen by points + comments, not by the model;
the model writes the sentences, and every number, title and link comes from the archive.</footer>`
}
</main>
<aside class="chat-panel" aria-label="Chat" hidden>
  <div class="chat-head"><strong>Chat</strong><span class="chat-about"></span><button class="chat-close" type="button" aria-label="Close the chat">×</button></div>
</aside>
<script src="../days.js"></script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

/** The page before any digest (the local server shows it at /): what digest does and how to start. */
const WELCOME = `<section class="welcome">
<h2>No digest yet</h2>
<p>digest keeps Hacker News and r/LocalLLaMA in an archive on this computer, and has your own AI agent (Claude,
Codex or opencode) write one page per day: the threads worth reading, each with what people said about it.</p>
<ol>
<li><strong>Sync</strong> fetches the past week into the archive: a few minutes the first time, no AI.</li>
<li>Then open the calendar (the date, top left) and click a day to <strong>make</strong> its digest: a minute or
two. Or turn on <strong>Daily</strong>, and each morning syncs and makes the day before on its own.</li>
</ol>
<p class="small">Writing needs one of the agents' programs on this computer, signed in with your own subscription:
<a href="https://github.com/openai/codex">Codex</a> (the default), <a href="https://github.com/anthropics/claude-code">Claude
Code</a> or <a href="https://opencode.ai">opencode</a>. digest finds them where their installers put them.</p>
</section>`;

/** That page, for today. */
export function renderWelcome(today: string): string {
  return renderPage({ date: today, generated: Math.floor(Date.now() / 1000), sources: [] });
}

type Context = {
  source: SourcePage;
  date: string;
  byRef: Map<string, Thread>;
  comments: Map<string, PackedComment>;
};

function renderSource(source: SourcePage, date: string): string {
  const byRef = new Map<string, Thread>(source.threads.map((thread) => [thread.ref, thread]));
  const comments = new Map<string, PackedComment>();
  for (const candidate of source.candidates) {
    for (const comment of candidate.picked) {
      comments.set(comment.ref, comment);
      for (const reply of comment.children) comments.set(reply.ref, reply);
    }
  }
  const context = { source, date, byRef, comments };
  const totalComments = source.threads.reduce((sum, thread) => sum + thread.comments, 0);

  let body: string;
  if (source.summary) {
    const highlights = source.summary.highlights.map((line) => `<li>${prose(line, context)}</li>`).join("");
    body = `<ul class="highlights">${highlights}</ul>
${source.summary.sections
  .map(
    (section) => `<section>
  <h3>${escape(mask(section.title))}</h3>
  <div class="cards">${section.items.map((item) => renderCard(item, context)).join("")}</div>
</section>`,
  )
  .join("\n")}`;
  } else {
    body = `<p class="problem">No summary: ${escape(source.error ?? "the model wasn't run")}. The day's threads are listed below.</p>`;
  }

  const notes = [...source.notes];
  if (source.unknown.length > 0) {
    notes.unshift(
      `The model cited ${source.unknown.length} ref${source.unknown.length === 1 ? "" : "s"} it wasn't given (${source.unknown.map(escape).join(", ")}); they're marked “?”.`,
    );
  }

  const leftOut = source.threads.filter((thread) => !source.covered.has(thread.ref));
  const shown = leftOut.slice(0, LEFT_OUT);
  const more = leftOut.length - shown.length;

  return `<div class="source" id="${escape(source.name)}" data-source="${escape(source.name)}">
<p class="stats">${escape(source.label)} · ${number.format(source.threads.length)} posts · ${number.format(totalComments)} comments</p>
${body}
<details class="left-out"${source.summary ? "" : " open"}>
  <summary>Not in the digest: ${number.format(leftOut.length)} posts, most active first</summary>
  <ul class="rows">${shown.map((thread) => threadRow(thread, source.name)).join("")}</ul>
  ${more > 0 ? `<p class="small">and ${number.format(more)} more with less activity</p>` : ""}
</details>
${notes.map((note) => `<p class="small note">${note}</p>`).join("\n")}
<p class="small">Summarised by <code>${escape(source.agent)}</code> from the ${source.candidates.length} most active of ${number.format(source.threads.length)} posts.</p>
</div>`;
}

function renderCard(item: Item, context: Context): string {
  const threads = item.threads.map((ref) => context.byRef.get(ref)).filter((thread) => thread !== undefined);
  const main = threads[0];
  const name = context.source.name;
  let facts = "";
  if (main) {
    const article = articleUrl(main, name);
    facts = `<p class="facts">
      <a href="${escape(threadUrl(main, name))}">${number.format(main.score)} points · ${number.format(main.comments)} comments</a>${article ? ` · <a href="${escape(article)}">${escape(domainOf(article))}</a>` : ""}${threads.length > 1 ? ` · <span>+${threads.length - 1} thread${threads.length > 2 ? "s" : ""}</span>` : ""}
    </p>`;
  }
  const detail = item.detail.trim() ? `<p class="detail">${prose(item.detail, context)}</p>` : "";
  // What a chat about this card starts from: what the digest said, and the threads to look up.
  const ask = [
    `They're asking about this item of the ${context.source.label} digest for ${context.date}: "${mask(item.headline)}".`,
    `The digest said: ${mask(item.gist)} ${mask(item.detail)}`.trim(),
    `Its threads: ${item.threads.join(", ")}.`,
  ].join("\n");
  return `<article class="card">
    <h4>${escape(mask(item.headline))}</h4>
    <p class="gist">${prose(item.gist, context)}</p>
    <div class="foot">${facts}<button class="ask" type="button" data-context="${escape(ask)}" data-title="${escape(mask(item.headline))}" hidden>Ask</button></div>
    <details>
      <summary>More</summary>
      ${detail}
      <ul class="rows">${threads.map((thread) => threadRow(thread, name)).join("")}</ul>
    </details>
  </article>`;
}

/** The model's sentences: escaped, **bold** and *italics* kept, each citation a numbered link. */
function prose(text: string, context: Context): string {
  let n = 0;
  // `[a] [b]` is one group of citations, "1, 2", not two superscripts that read as "12".
  const parts: ReturnType<typeof splitCitations> = [];
  for (const part of splitCitations(text)) {
    const last = parts.at(-1);
    const beforeLast = parts.at(-2);
    if ("refs" in part && last && "refs" in last) last.refs.push(...part.refs);
    else if (
      "refs" in part &&
      last &&
      "text" in last &&
      !last.text.trim() &&
      beforeLast &&
      "refs" in beforeLast
    ) {
      parts.pop();
      beforeLast.refs.push(...part.refs);
    } else parts.push(part);
  }
  return parts
    .map((part) => {
      if ("text" in part) return inline(escape(mask(part.text)));
      const links = part.refs.map((ref) => {
        n += 1;
        const thread = context.byRef.get(ref);
        if (thread) {
          return `<a class="cite" href="${escape(threadUrl(thread, context.source.name))}" title="${escape(mask(thread.title))}">${n}</a>`;
        }
        const comment = context.comments.get(ref);
        if (comment) {
          const [, post] = ref.split("/");
          const tip = `${comment.author ?? "[deleted]"}: ${comment.body.replace(/\s+/g, " ").slice(0, 280)}`;
          return `<a class="cite" href="${escape(commentUrl(context.source.name, post!, comment.id))}" title="${escape(mask(tip))}">${n}</a>`;
        }
        return `<span class="cite bad" title="${escape(ref)} wasn't in what the model was given">?</span>`;
      });
      return `<sup>${links.join("")}</sup>`;
    })
    .join("")
    .replace(/\s+(<sup>)/g, "$1")
    .trim();
}

function threadRow(thread: Thread, source: string): string {
  const article = articleUrl(thread, source);
  return `<li>
    <div><a class="title" href="${escape(threadUrl(thread, source))}">${escape(mask(thread.title))}</a>
    <span class="meta">${number.format(thread.score)} points · ${number.format(thread.comments)} comments${article ? ` · <a href="${escape(article)}">${escape(domainOf(article))}</a>` : ""}</span></div>
    <button class="ref" data-ref="${escape(thread.ref)}" title="Copy “${escape(thread.ref)}” to ask an agent about it">copy ref</button>
  </li>`;
}

/** The discussion. */
export function threadUrl(thread: Thread, source: string): string {
  return source === "hn"
    ? `https://news.ycombinator.com/item?id=${thread.id}`
    : `https://www.reddit.com/r/LocalLLaMA/comments/${thread.id}/`;
}

export function commentUrl(source: string, post: string, comment: string): string {
  return source === "hn"
    ? `https://news.ycombinator.com/item?id=${comment}`
    : `https://www.reddit.com/r/LocalLLaMA/comments/${post}/comment/${comment}/`;
}

/** What the post links to, when that's somewhere other than its own discussion. */
function articleUrl(thread: Thread, source: string): string | null {
  if (!thread.url || !/^https?:\/\//.test(thread.url)) return null;
  if (source !== "hn" && thread.url.includes(`/comments/${thread.id}`)) return null;
  try {
    new URL(thread.url);
    return thread.url;
  } catch {
    return null;
  }
}

function domainOf(url: string): string {
  return new URL(url).hostname.replace(/^www\./, "");
}

function inline(html: string): string {
  return html
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, "$1<em>$2</em>");
}

export function escape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const LIGHT = `--bg: #f6f5f1; --surface: #ffffff; --raised: #fbfaf7; --text: #1d1c1a; --muted: #6f6b63;
  --line: #e4e0d6; --accent: #b4441b; --accent-soft: #f5e4da; --bad: #b3261e; color-scheme: light;`;
const DARK = `--bg: #141312; --surface: #1d1c1a; --raised: #232220; --text: #ebe8e1; --muted: #9e998e;
  --line: #312f2b; --accent: #f08a5d; --accent-soft: #3a2a22; --bad: #f2b8b5; color-scheme: dark;`;

const STYLE = `
:root { ${LIGHT} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${DARK} } }
:root[data-theme="dark"] { ${DARK} }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--bg); color: var(--text);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
a { color: inherit; }
.wrap { max-width: 68rem; margin: 0 auto; padding: 0 16px; }
.top { position: sticky; top: 0; z-index: 1; background: color-mix(in srgb, var(--bg) 90%, transparent);
  backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); }
.bar { display: flex; align-items: center; justify-content: space-between; gap: .5rem 1rem; flex-wrap: wrap;
  padding-top: .55rem; padding-bottom: .55rem; }
h1 { font-size: 1.1rem; margin: 0; letter-spacing: -.01em; }
h1 .version { font-size: .7rem; font-weight: 400; color: var(--muted); letter-spacing: 0; }
.when { display: flex; align-items: center; gap: .5rem; }
.days { position: relative; display: flex; align-items: center; }
.step { text-decoration: none; color: var(--muted); font-size: 1.25rem; line-height: 1; padding: .05rem .45rem .2rem;
  border-radius: 6px; }
.step:hover { color: var(--text); background: var(--surface); }
.pick { font: inherit; color: var(--muted); background: none; border: 1px solid transparent; border-radius: 6px;
  padding: .1rem .45rem; cursor: pointer; }
.pick:hover, .pick[aria-expanded="true"] { color: var(--text); border-color: var(--line); background: var(--surface); }
.to-today { font: inherit; font-size: .8rem; color: var(--muted); background: none; border: 1px solid var(--line);
  border-radius: 999px; padding: .12rem .6rem; cursor: pointer; }
.to-today:hover { color: var(--text); background: var(--surface); }
.calendar { position: absolute; top: calc(100% + .45rem); left: 0; z-index: 3; width: 17rem; padding: .6rem;
  background: var(--surface); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 10px 30px rgb(0 0 0 / .14); }
.cal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: .35rem; font-size: .9rem; }
.cal-head button { font: inherit; font-size: 1.15rem; line-height: 1; background: none; border: 0; border-radius: 6px;
  color: var(--muted); cursor: pointer; padding: .1rem .5rem .25rem; }
.cal-head button:hover:not(:disabled) { color: var(--text); background: var(--raised); }
.cal-head button:disabled { opacity: .3; cursor: default; }
.cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; text-align: center; font-size: .82rem; }
.cal-grid b { font-weight: 500; font-size: .7rem; color: var(--muted); padding: .2rem 0; }
.cal-grid a, .cal-grid span { padding: .3rem 0; border-radius: 6px; }
.cal-grid a { text-decoration: none; font-weight: 600; color: var(--accent); background: var(--accent-soft); }
.cal-grid a:hover { box-shadow: inset 0 0 0 1px var(--accent); }
.cal-grid a.current { color: var(--surface); background: var(--accent); }
.cal-grid .off { color: var(--muted); opacity: .45; }
.cal-grid .make { font: inherit; color: var(--muted); background: none; border: 1px dashed var(--line);
  border-radius: 6px; padding: .3rem 0; cursor: pointer; }
.cal-grid .make:hover { color: var(--accent); border-color: var(--accent); }
.cal-grid .make.busy { color: var(--accent); border-style: solid; animation: pulse 1.4s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .45; } }
.cal-note { margin: .5rem 0 0; font-size: .75rem; color: var(--muted); }
.cal-ask { margin-top: .55rem; padding-top: .55rem; border-top: 1px solid var(--line); font-size: .84rem; }
.cal-ask p { margin: 0 0 .45rem; }
.cal-ask .small { margin: 0 0 .5rem; }
.cal-ask button, .job button { font: inherit; font-size: .8rem; padding: .25rem .75rem; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--line); color: var(--text); background: var(--raised); }
.cal-ask .go { border-color: var(--accent); color: var(--surface); background: var(--accent); font-weight: 600; }
.jobs { display: flex; flex-direction: column; gap: .35rem; padding-bottom: .55rem; }
.job { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .7rem; padding: .45rem .75rem;
  font-size: .84rem; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; }
.job strong { font-weight: 600; }
.job .parts { color: var(--muted); font-size: .8rem; }
.job .meter { flex: 1 1 8rem; height: 4px; border-radius: 2px; background: var(--line); overflow: hidden; }
.job .meter i { display: block; height: 100%; width: 0; background: var(--accent); transition: width .5s; }
.job .meter.moving i { width: 30%; animation: moving 1.2s ease-in-out infinite alternate; }
@keyframes moving { from { transform: translateX(0); } to { transform: translateX(233%); } }
.job.failed { border-color: var(--bad); }
.job.failed .why { color: var(--bad); font-size: .8rem; flex-basis: 100%; }
.job a { color: var(--accent); font-weight: 600; }
.job .dismiss { border: 0; background: none; color: var(--muted); font-size: 1.1rem; line-height: 1; padding: 0 .2rem;
  margin-left: auto; }
.job .stop-job { display: inline-flex; padding: .25rem; border: 1px solid var(--line); border-radius: 7px;
  background: var(--raised); color: var(--muted); cursor: pointer; }
.job .stop-job svg { width: 12px; height: 12px; fill: currentColor; }
.job .stop-job:hover { color: var(--bad); border-color: var(--bad); }
.job .stop-job:disabled { opacity: .5; cursor: default; }
.actions { display: flex; align-items: center; gap: .5rem; }
.ask-day { font: inherit; font-size: .88rem; padding: .28rem .9rem; border-radius: 999px; border: 1px solid var(--accent);
  color: var(--accent); background: none; cursor: pointer; }
.ask-day:hover, body.chatting .ask-day { background: var(--accent-soft); }
.daily-box { position: relative; }
.daily { display: inline-flex; align-items: center; gap: .3rem; font: inherit; font-size: .88rem; padding: .28rem .75rem;
  border-radius: 999px; border: 1px solid var(--line); color: var(--muted); background: none; cursor: pointer;
  position: relative; font-variant-numeric: tabular-nums; }
.daily svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round;
  stroke-linejoin: round; }
.daily:hover, .daily[aria-expanded="true"] { color: var(--text); background: var(--surface); }
.daily.off { border-style: dashed; }
.daily.running svg { color: var(--accent); animation: pulse 1.4s ease-in-out infinite; }
/* the last morning run failed: a dot, until a run goes well */
.daily.failed::after { content: ""; position: absolute; top: -2px; right: -2px; width: 8px; height: 8px;
  border-radius: 50%; background: var(--bad); border: 2px solid var(--bg); }
.daily-pop { position: absolute; top: calc(100% + .45rem); right: 0; z-index: 3; width: 21rem; max-width: calc(100vw - 32px);
  padding: .75rem .85rem; font-size: .86rem; background: var(--surface); border: 1px solid var(--line);
  border-radius: 12px; box-shadow: 0 10px 30px rgb(0 0 0 / .14); }
.daily-pop p { margin: 0 0 .5rem; }
.daily-pop .small { font-size: .8rem; color: var(--muted); }
.daily-pop .bad { color: var(--bad); }
.daily-pop pre { margin: 0 0 .55rem; padding: .45rem .55rem; max-height: 10rem; overflow: auto; font-size: .72rem;
  white-space: pre-wrap; word-break: break-word; background: var(--raised); border: 1px solid var(--line); border-radius: 8px; }
.daily-set { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; margin: .65rem 0 .55rem; padding-top: .65rem;
  border-top: 1px solid var(--line); }
.daily-set input { font: inherit; font-size: .84rem; padding: .18rem .4rem; color: var(--text); background: var(--raised);
  border: 1px solid var(--line); border-radius: 7px; }
.daily-set button { font: inherit; font-size: .8rem; padding: .25rem .75rem; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--line); color: var(--text); background: var(--raised); }
.daily-set .go { border-color: var(--accent); color: var(--surface); background: var(--accent); font-weight: 600; }
.daily-set button:disabled { opacity: .55; cursor: default; }
.daily-set .off-button { margin-left: auto; }
.daily-pop .note { margin: 0; font-size: .75rem; color: var(--muted); }
.sync { display: inline-flex; align-items: center; gap: .3rem; font: inherit; font-size: .88rem; padding: .28rem .75rem;
  border-radius: 999px; border: 1px solid var(--line); color: var(--muted); background: none; cursor: pointer; }
.sync svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round;
  stroke-linejoin: round; }
.sync:hover:not(:disabled) { color: var(--text); background: var(--surface); }
.sync:disabled { cursor: default; }
.sync:disabled svg { animation: turn 1s linear infinite; }
@keyframes turn { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .sync:disabled svg { animation-duration: 4s; } }
.tabs { display: flex; gap: .25rem; padding: .2rem; border-radius: 999px; background: var(--surface);
  border: 1px solid var(--line); }
.tabs:empty { display: none; }
.tab { text-decoration: none; font-size: .88rem; padding: .25rem .8rem; border-radius: 999px; color: var(--muted); }
.tab[aria-current="page"] { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.source { padding: 1.25rem 0 1rem; scroll-margin-top: 4rem; }
main { transition: opacity .16s ease; view-transition-name: day; }
main.leaving { opacity: .4; }
main.entering { opacity: 0; transition: none; }
/* Switching days (goTo): the day's content slides a little, the way you went; nothing else moves. */
::view-transition-old(root), ::view-transition-new(root) { animation: none; }
::view-transition-old(day) { animation: .17s ease-in both day-out-start; }
::view-transition-new(day) { animation: .19s ease-out both day-in-end; }
:root[data-going="earlier"]::view-transition-old(day) { animation-name: day-out-end; }
:root[data-going="earlier"]::view-transition-new(day) { animation-name: day-in-start; }
@keyframes day-out-start { to { opacity: 0; transform: translateX(-24px); } }
@keyframes day-out-end { to { opacity: 0; transform: translateX(24px); } }
@keyframes day-in-end { from { opacity: 0; transform: translateX(24px); } }
@keyframes day-in-start { from { opacity: 0; transform: translateX(-24px); } }
.welcome { max-width: 40rem; margin: 2.5rem 0 3rem; }
.welcome h2 { margin: 0 0 .6rem; font-size: 1.35rem; }
.welcome li { margin: .35rem 0; }
.welcome .small { font-size: .84rem; color: var(--muted); }
.welcome code { font-size: .82em; }
.stats { margin: 0 0 .6rem; font-size: .8rem; color: var(--muted); }
.partial { margin: 1.1rem 0 0; padding: .55rem .8rem; font-size: .88rem; border: 1px dashed var(--accent);
  border-radius: 10px; background: var(--accent-soft); }
.partial button { font: inherit; font-size: .8rem; margin-left: .4rem; padding: .15rem .65rem; border-radius: 7px;
  border: 1px solid var(--accent); color: var(--accent); background: var(--surface); cursor: pointer; }
.cal-grid a.part { background: none; box-shadow: inset 0 0 0 1px var(--accent); }
.cal-grid a.part.current { color: var(--surface); background: var(--accent); }
.cal-grid .make.today { border-color: var(--accent); color: var(--accent); }
.highlights { margin: 0 0 1.5rem; padding: .9rem 1.1rem .9rem 2rem; background: var(--surface);
  border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 10px; font-size: 1.02rem; }
.highlights li { margin: .2rem 0; }
.highlights li::marker { color: var(--accent); }
h3 { font-size: .75rem; text-transform: uppercase; letter-spacing: .09em; color: var(--muted); margin: 1.6rem 0 .6rem; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr)); gap: .75rem;
  align-items: start; }
.card { display: flex; flex-direction: column; padding: .85rem 1rem .6rem; background: var(--surface);
  border: 1px solid var(--line); border-radius: 12px; }
.card h4 { margin: 0 0 .3rem; font-size: 1rem; line-height: 1.3; letter-spacing: -.01em; }
.gist { margin: 0 0 .5rem; color: var(--text); }
.foot { display: flex; align-items: flex-end; gap: .5rem; margin-top: auto; }
.facts { flex: 1; margin: 0; padding-top: .35rem; font-size: .8rem; color: var(--muted); }
.ask { font: inherit; font-size: .75rem; color: var(--accent); background: none; border: 1px solid var(--line);
  border-radius: 6px; padding: .05rem .55rem; cursor: pointer; }
.ask:hover { border-color: var(--accent); }
.facts a { text-decoration: none; }
.facts a:hover { color: var(--text); text-decoration: underline; }
.card details { margin-top: .35rem; border-top: 1px solid var(--line); padding-top: .35rem; }
.card summary { cursor: pointer; font-size: .8rem; color: var(--muted); list-style: none; }
.card summary::-webkit-details-marker { display: none; }
.card summary::before { content: "▸ "; }
.card details[open] summary::before { content: "▾ "; }
.detail { margin: .45rem 0 .5rem; font-size: .9rem; }
sup { line-height: 0; }
.cite { margin-left: .12em; font-size: .68rem; font-weight: 600; text-decoration: none; color: var(--muted); }
.cite:hover { color: var(--accent); }
.cite + .cite::before { content: ","; margin-right: .1em; color: var(--muted); }
.cite.bad { color: var(--bad); cursor: help; }
.rows { list-style: none; margin: .4rem 0 0; padding: 0; }
.rows li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: .6rem;
  padding: .35rem .5rem; margin: 0 0 .25rem; background: var(--raised); border: 1px solid var(--line);
  border-radius: 8px; font-size: .84rem; }
.rows .title { display: block; text-decoration: none; font-weight: 550; overflow-wrap: anywhere; }
.rows .title:hover { text-decoration: underline; }
.rows .meta { font-size: .78rem; color: var(--muted); }
.ref { font: inherit; font-size: .72rem; color: var(--muted); background: none; border: 1px solid var(--line);
  border-radius: 6px; padding: .05rem .4rem; cursor: pointer; white-space: nowrap; }
.ref:hover { color: var(--text); }
.ref.done { color: var(--accent); border-color: var(--accent); }
.left-out { margin: 2rem 0 .75rem; }
.left-out > summary { cursor: pointer; color: var(--muted); font-size: .9rem; }
.left-out .rows { max-width: 46rem; }
.small { font-size: .8rem; color: var(--muted); margin: .4rem 0; }
.problem { color: var(--bad); }
code { font-size: .9em; }
footer { font-size: .8rem; color: var(--muted); padding: 1.5rem 0 3rem; border-top: 1px solid var(--line); }
.chat-panel { position: fixed; top: 0; right: 0; bottom: 0; z-index: 2; width: min(30rem, 100%); display: flex;
  flex-direction: column; background: var(--surface); border-left: 1px solid var(--line);
  box-shadow: -10px 0 30px rgb(0 0 0 / .08); }
.chat-head { display: flex; align-items: center; gap: .6rem; padding: .55rem .6rem .55rem 1rem;
  border-bottom: 1px solid var(--line); }
.chat-about { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted);
  font-size: .85rem; }
.chat-close { font: inherit; font-size: 1.4rem; line-height: 1; padding: 0 .4rem .15rem; background: none; border: 0;
  border-radius: 6px; color: var(--muted); cursor: pointer; }
.chat-close:hover { color: var(--text); background: var(--raised); }
.chat-panel acp-chat { flex: 1; min-height: 0; --chat-bg: var(--surface); --chat-surface: var(--raised);
  --chat-text: var(--text); --chat-muted: var(--muted); --chat-line: var(--line); --chat-accent: var(--accent);
  --chat-accent-soft: var(--accent-soft); --chat-error: var(--bad); }
@media (min-width: 76rem) { body.chatting { padding-right: 30rem; } }
/* In the desktop app (shell/electron/windows.ts) the header is the window's title bar: dragged to move the
   window, with the window's buttons drawn over its right end in its colour (--bg), and no scrollbar beside them
   (the page still scrolls with the wheel, touchpad and keys). */
html.desktop { scrollbar-width: none; }
html.desktop::-webkit-scrollbar { display: none; }
html.desktop .top { background: var(--bg); backdrop-filter: none;
  padding-right: max(0px, calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw))); }
html.desktop .bar { -webkit-app-region: drag; user-select: none; min-height: env(titlebar-area-height, auto); }
html.desktop .bar :is(a, button, input, nav, .calendar, .daily-pop) { -webkit-app-region: no-drag; }
html.desktop .bar input { user-select: text; }
html.desktop .chat-panel { top: env(titlebar-area-height, 0px); }
html.desktop.mac .top { padding-left: 76px; }
html.desktop.mac .chat-panel { top: 55px; }
`;

// The page's script, kept free of template literals (it sits inside one). Without script, both sources show
// one after the other and the rest simply isn't there.
//
// - Tabs: one source at a time, chosen by the URL's #hash, else the last one viewed, else the first.
// - Days: the arrows (and ← →) and the calendar move between the days that have a page, listed by
//   ../days.js (app/digest.ts writes it, the local server makes it); the tab shown stays.
// - Chat: only when the page comes from the local server (`pnpm serve`, app/serve.ts), which answers
//   /chat/agents and serves acp-chat's <acp-chat> element. Opened from disk, none of it shows.
const SCRIPT = `
// in the desktop app (Electron): the header is the window's title bar (STYLE, html.desktop)
if (/ Electron\\//.test(navigator.userAgent)) {
  document.documentElement.classList.add("desktop");
  // macOS keeps its window buttons, on the left of the header
  if (/Macintosh/.test(navigator.userAgent)) document.documentElement.classList.add("mac");
}
// the day shown: its sources and tabs (switching days in place swaps them, see goTo)
let sources = [...document.querySelectorAll(".source")];
let tabs = [...document.querySelectorAll(".tab")];
// (none on the page before any digest)
let current = sources[0] ? sources[0].dataset.source : "";
function show(name, remember) {
  if (!sources.length) { updateSteps(); return; }
  if (!sources.some((s) => s.dataset.source === name)) name = sources[0].dataset.source;
  current = name;
  for (const s of sources) s.hidden = s.dataset.source !== name;
  for (const t of tabs) {
    if (t.dataset.tab === name) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
  }
  if (remember) { try { localStorage.setItem("digest-tab", name); } catch {} }
  updateSteps();
}
document.addEventListener("click", async (event) => {
  const button = event.target.closest("button.ref");
  if (!button) return;
  const ref = button.dataset.ref;
  try { await navigator.clipboard.writeText(ref); }
  catch {
    const field = document.createElement("textarea");
    field.value = ref; document.body.append(field); field.select(); document.execCommand("copy"); field.remove();
  }
  button.textContent = "copied"; button.classList.add("done");
  setTimeout(() => { button.textContent = "copy ref"; button.classList.remove("done"); }, 1500);
});

let date = document.documentElement.dataset.date;
const days = Array.isArray(window.DIGEST_DAYS) ? [...window.DIGEST_DAYS] : [];
if (!days.includes(date)) { days.push(date); days.sort(); }
const steps = {};
function findSteps() { steps.prev = days.filter((d) => d < date).at(-1); steps.next = days.find((d) => d > date); }
findSteps();
const dayUrl = (day) => "../" + day + "/index.html#" + current;
function updateSteps() {
  for (const link of document.querySelectorAll(".step")) {
    const day = steps[link.dataset.step];
    link.hidden = !day;
    if (day) link.href = dayUrl(day);
  }
  // Today: hidden on today itself
  document.querySelector(".to-today").hidden = date === localToday();
}
function localToday() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}
// Today: its digest if it has one (even "so far"); else, served, the calendar asking to make it so far;
// else the latest day there is.
document.querySelector(".to-today").addEventListener("click", (event) => {
  // not a click "outside the calendar", which would close the one this opens
  event.stopPropagation();
  const now = localToday();
  if (days.includes(now)) { goTo(now, true); return; }
  if (canMake) {
    openCalendar(true);
    month = now.slice(0, 7);
    asking = now;
    drawCalendar();
    return;
  }
  const latest = days.at(-1);
  if (latest && latest !== date) goTo(latest, true);
});
document.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.target.closest("input, textarea, select, [contenteditable], acp-chat")) return;
  if (event.key === "Escape") { openCalendar(false); openDaily(false); return; }
  // from the day on its way, if one is (keys pressed faster than a slide), else the day shown
  const from = heading || date;
  const day = event.key === "ArrowLeft" ? days.filter((d) => d < from).at(-1) :
    event.key === "ArrowRight" ? days.find((d) => d > from) : null;
  if (day) goTo(day, true);
});

const nav = document.querySelector(".days");
const pick = nav.querySelector(".pick");
const calendar = nav.querySelector(".calendar");
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
let month = date.slice(0, 7);
// From the local server (/api/days): the days that could be made, today (made so far), who would write
// them, the jobs. The partial days (made before they were over) come with days.js too.
let makeable = [];
let today = null;
let madeBy = "";
let jobs = [];
let asking = null;
let partial = window.DIGEST_PARTIAL && typeof window.DIGEST_PARTIAL === "object" ? window.DIGEST_PARTIAL : {};
const longDay = (day) => new Date(day + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const clock = (seconds) => new Date(seconds * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayName = (day) => (day === "sync" ? "The archive" : day === today ? "Today so far" : longDay(day));
let syncedAt = null;
// as the server does: a day not over, only just over, or not wholly in the archive (past its last sync)
function syncsFirst(day) {
  const end = new Date(day + "T00:00:00");
  end.setDate(end.getDate() + 1);
  return end.getTime() / 1000 > Math.min(syncedAt || 0, Date.now() / 1000 - 6 * 3600);
}
function drawCalendar() {
  const [year, number] = month.split("-").map(Number);
  const lead = (new Date(year, number - 1, 1).getDay() + 6) % 7;
  const count = new Date(year, number, 0).getDate();
  const have = new Set(days);
  const months = days.concat(makeable, today ? [today] : []).map((d) => d.slice(0, 7));
  const arrow = (delta, label, enabled) =>
    '<button type="button" data-month="' + delta + '" aria-label="' + label + '"' + (enabled ? "" : " disabled") + ">" +
    (delta < 0 ? "‹" : "›") + "</button>";
  let html = '<div class="cal-head">' + arrow(-1, "Previous month", months.some((m) => m < month)) +
    "<strong>" + monthName.format(new Date(year, number - 1, 1)) + "</strong>" +
    arrow(1, "Next month", months.some((m) => m > month)) + '</div><div class="cal-grid">';
  for (const name of ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]) html += "<b>" + name + "</b>";
  for (let i = 0; i < lead; i++) html += "<span></span>";
  const running = new Set(jobs.filter((j) => j.state === "queued" || j.state === "running").map((j) => j.date));
  for (let n = 1; n <= count; n++) {
    const day = month + "-" + String(n).padStart(2, "0");
    const classes = [day === date ? "current" : "", partial[day] ? "part" : ""].filter(Boolean).join(" ");
    if (have.has(day))
      html += '<a href="' + dayUrl(day) + '"' + (classes ? ' class="' + classes + '"' : "") +
        (day === date ? ' aria-current="date"' : "") +
        (partial[day] ? ' title="So far: up to ' + clock(partial[day]) + '"' : "") + ">" + n + "</a>";
    else if (makeable.includes(day) || day === today)
      html += '<button type="button" class="make' + (day === today ? " today" : "") + (running.has(day) ? " busy" : "") +
        '" data-make="' + day + '" title="' + (running.has(day) ? "Being made" : day === today ? "Today so far: make it" :
        "No digest yet: make it") + '">' + n + "</button>";
    else html += '<span class="off">' + n + "</span>";
  }
  html += "</div>";
  if (makeable.length || today) {
    html += '<p class="cal-note">' + (makeable.length ? "Dashed: archived, no digest yet. " : "") +
      (today ? "Today can be made so far. " : "") + "Click one to make it." +
      (Object.keys(partial).length ? " Outlined: made before the day was over." : "") +
      (timer && timer.available && !timer.on ? " The morning run is off: days are made only when you ask (Daily)." : "") + "</p>";
  }
  if (asking) {
    html += '<div class="cal-ask"><p>Make ' + (asking === today ? "<strong>today so far</strong>" :
      "the digest for <strong>" + longDay(asking) + "</strong>") + "?</p>" +
      '<p class="small">' + (syncsFirst(asking) ? "The archive is synced first. " : "") +
      (madeBy || "The digest's agent") + " writes it, in about a minute or two.</p>" +
      '<button type="button" class="go" data-go="' + asking + '">Make it</button> ' +
      '<button type="button" data-cancel>Not now</button></div>';
  }
  calendar.innerHTML = html;
}
function openCalendar(open) {
  calendar.hidden = !open;
  if (!open) asking = null;
  pick.setAttribute("aria-expanded", String(open));
  if (open) { month = date.slice(0, 7); drawCalendar(); }
}
pick.addEventListener("click", () => openCalendar(calendar.hidden));
calendar.addEventListener("click", (event) => {
  const make = event.target.closest("[data-make]");
  if (make) { asking = make.classList.contains("busy") ? null : make.dataset.make; drawCalendar(); return; }
  const go = event.target.closest("[data-go]");
  if (go) { startJob(go.dataset.go); asking = null; openCalendar(false); return; }
  if (event.target.closest("[data-cancel]")) { asking = null; drawCalendar(); return; }
  const button = event.target.closest("[data-month]");
  if (!button) return;
  const [year, number] = month.split("-").map(Number);
  const next = new Date(year, number - 1 + Number(button.dataset.month), 1);
  month = next.getFullYear() + "-" + String(next.getMonth() + 1).padStart(2, "0");
  drawCalendar();
});
// composedPath: the month arrows are redrawn by their own click, so they're no longer in the page by now.
document.addEventListener("click", (event) => {
  if (!calendar.hidden && !event.composedPath().includes(nav)) openCalendar(false);
});

const panel = document.querySelector(".chat-panel");
let chat = null;
function cite(ref) {
  const [source, post, comment] = ref.split("/");
  if (!post) return null;
  let href;
  if (source === "hn") href = "https://news.ycombinator.com/item?id=" + (comment || post);
  else if (source === "localllama")
    href = "https://www.reddit.com/r/LocalLLaMA/comments/" + post + "/" + (comment ? "comment/" + comment + "/" : "");
  else return null;
  const row = document.querySelector('.ref[data-ref="' + CSS.escape(source + "/" + post) + '"]');
  const title = row ? row.closest("li").querySelector(".title").textContent : ref;
  return { href, title: comment ? "A comment on: " + title : title };
}
function openChat(open) {
  panel.hidden = !open;
  document.body.classList.toggle("chatting", open);
}
if (location.protocol === "http:" || location.protocol === "https:") {
  fetch("/chat/agents")
    .then((response) => (response.ok ? import("/chat/element.js") : null))
    .then((loaded) => {
      if (!loaded) return;
      chat = document.createElement("acp-chat");
      chat.setAttribute("endpoint", "/chat/");
      chat.cite = cite;
      // what the chat shown is about, in the panel's header (it changes when one is opened from History)
      chat.addEventListener("about", (event) => {
        panel.querySelector(".chat-about").textContent = event.detail ? event.detail.label : "";
      });
      panel.append(chat);
      for (const button of document.querySelectorAll(".ask, .ask-day")) button.hidden = false;
    })
    .catch(() => {});
}
document.addEventListener("click", (event) => {
  if (!chat) return;
  const ask = event.target.closest(".ask");
  if (ask) {
    openChat(true);
    chat.start(ask.dataset.context, "What is this about, and what did the comments make of it?",
      { key: date + " " + ask.dataset.title, label: ask.dataset.title });
    return;
  }
  const day = event.target.closest(".ask-day");
  if (day) {
    if (!panel.hidden) { openChat(false); return; }
    openChat(true);
    // this day's last chat, saved; else a new one
    if (chat.empty) {
      chat.reopen(date).then((found) => {
        if (!found) chat.start(day.dataset.context, undefined, { key: date, label: "The whole day, " + longDay(date) });
        chat.focus();
      });
    } else chat.focus();
    return;
  }
  if (event.target.closest(".chat-close")) openChat(false);
});

// Making days: the jobs bar under the header, fed by the server's events; a day made joins the arrows and
// the calendar. Finished jobs show until dismissed, for ten minutes at most. The daily timer's run shows there
// too, said to be its, with no stop button: it's the timer's to stop.
const jobsBar = document.querySelector(".jobs");
const dismissed = new Set();
try { for (const d of JSON.parse(sessionStorage.getItem("digest-dismissed") || "[]")) dismissed.add(d); } catch {}
const expected = 9000; // a source's answer, in characters, roughly: for the meter
function sourceShare(p) {
  if (p.state === "done" || p.state === "failed") return 1;
  if (p.state === "writing") return 0.15 + 0.85 * Math.min(p.chars / expected, 0.97);
  return p.state === "thinking" ? 0.08 : 0;
}
const partSays = (p) =>
  p.label === "Sync" ? (p.state === "done" ? "archive synced" : "syncing: " + (p.detail || "starting")) : p.label + " " + p.state;
function drawJobs() {
  const now = Date.now();
  const shown = jobs.filter((j) => j.state === "queued" || j.state === "running" ||
    (!dismissed.has(j.date + ":" + j.finished) && now - (j.finished || 0) < 600000));
  jobsBar.hidden = shown.length === 0;
  jobsBar.innerHTML = shown.map((j) => {
    const parts = Object.values(j.sources);
    const label = "<strong>" + dayName(j.date) + "</strong>";
    const close = '<button type="button" class="dismiss" data-dismiss="' + j.date + ":" + j.finished + '" aria-label="Dismiss">×</button>';
    if (j.state === "done" && j.date === "sync") return '<div class="job">' + label + " is up to date" + close + "</div>";
    if (j.state === "done") return '<div class="job">' + label + ' is ready: <a href="' + dayUrl(j.date) + '">open it</a>' + close + "</div>";
    if (j.state === "failed") return '<div class="job failed">' + label + (j.date === "sync" ? " couldn't be synced " : " couldn't be made ") +
      '<button type="button" data-retry="' + j.date + '">Try again</button>' + close +
      '<span class="why"></span></div>';
    const stop = j.daily ? "" : '<button type="button" class="stop-job" data-stop="' + j.date + '" title="Stop making it" aria-label="Stop making it">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button>';
    if (j.state === "stopped" && j.date === "sync") return '<div class="job">' + "The sync stopped (what it fetched is kept)" + close + "</div>";
    if (j.state === "stopped") return '<div class="job">' + label + ": stopped, nothing changed" + close + "</div>";
    if (j.state === "running" && j.date === "sync") {
      const p = j.sources.sync || {};
      const meter = typeof p.share === "number"
        ? '<span class="meter"><i style="width:' + Math.round(p.share * 100) + '%"></i></span>'
        : '<span class="meter moving"><i></i></span>';
      return '<div class="job">' + (j.daily ? "The daily run is syncing" : "Syncing") + ' <strong>the archive</strong>' + meter + '<span class="parts"></span>' + stop + "</div>";
    }
    if (j.state === "queued") return '<div class="job">' + label + ": waiting for the one before" + (j.daily ? " (daily run)" : "") + stop + "</div>";
    // the meter: the sync first if there's one (a third of the way), then the sources
    const sync = j.sources.sync;
    const sources = Object.entries(j.sources).filter(([key]) => key !== "sync").map(([, p]) => p);
    const written = sources.length ? sources.reduce((sum, p) => sum + sourceShare(p), 0) / sources.length : 0;
    const share = sync && sync.state !== "done" ? 0.33 * (sync.share || 0.03) : sync ? 0.33 + 0.67 * written : written || 0.03;
    const seconds = Math.round((now - j.started) / 1000);
    const says = parts.map(partSays).join(" · ");
    return '<div class="job">' + (j.daily ? "The daily run is making " : "Making ") + label + '<span class="meter"><i style="width:' + Math.round(share * 100) + '%"></i></span>' +
      '<span class="parts">' + (says || "starting") + " · " + seconds + "s</span>" + stop + "</div>";
  }).join("");
  // the sync's words, as text: what it's reading and how far it has got, so it can't look stuck
  jobsBar.querySelectorAll(".job .parts:empty").forEach((line) => {
    const j = shown.find((job) => job.date === "sync" && job.state === "running");
    if (!j) return;
    const p = j.sources.sync || {};
    line.textContent = (p.detail || "starting") + " · no AI · " + Math.round((now - j.started) / 1000) + "s";
  });
  // the reason, as text (it can quote anything)
  const failed = shown.filter((j) => j.state === "failed");
  jobsBar.querySelectorAll(".why").forEach((line, i) => { line.textContent = failed[i] ? failed[i].error || "" : ""; });
}
function jobsChanged(list) {
  const before = new Set(jobs.filter((j) => j.state === "done").map((j) => j.finished + j.date));
  jobs = list;
  const syncing = jobs.some((j) => j.date === "sync" && (j.state === "queued" || j.state === "running"));
  syncButton.disabled = syncing;
  for (const j of jobs) {
    if (j.state !== "done" || before.has(j.finished + j.date)) continue;
    // the archive brought up to date: what can be made, and when it was synced, again from the server
    if (j.date === "sync") { loadDays(); continue; }
    if (j.date === today) partial[j.date] = Math.floor((j.finished || Date.now()) / 1000);
    else { delete partial[j.date]; makeable = makeable.filter((d) => d !== j.date); }
    if (!days.includes(j.date)) {
      days.push(j.date); days.sort();
      findSteps();
      updateSteps();
    }
  }
  drawJobs();
  if (!calendar.hidden) drawCalendar();
}
async function startJob(day) {
  try {
    const response = await fetch(day === "sync" ? "/api/sync" : "/api/make", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date: day }) });
    if (!response.ok) throw new Error(await response.text());
  } catch (error) {
    jobs = [{ date: day, state: "failed", error: String(error.message || error), sources: {}, finished: Date.now() }].concat(jobs.filter((j) => j.date !== day));
    drawJobs();
  }
}
jobsBar.addEventListener("click", (event) => {
  const halt = event.target.closest("[data-stop]");
  if (halt) {
    halt.disabled = true;
    fetch("/api/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date: halt.dataset.stop }) });
    return;
  }
  const retry = event.target.closest("[data-retry]");
  if (retry) { startJob(retry.dataset.retry); return; }
  const dismiss = event.target.closest("[data-dismiss]");
  if (!dismiss) return;
  dismissed.add(dismiss.dataset.dismiss);
  try { sessionStorage.setItem("digest-dismissed", JSON.stringify([...dismissed])); } catch {}
  drawJobs();
});
setInterval(() => { if (jobs.some((j) => j.state === "running")) drawJobs(); }, 1000);
// Sync: the archive brought up to date now, no AI (a job like a day's, named "sync"), to ask about what's new.
const syncButton = document.querySelector(".sync");
syncButton.addEventListener("click", () => { syncButton.disabled = true; startJob("sync"); });
function showSynced() {
  syncButton.title = "Fetch the new posts and comments now (no AI)" +
    (syncedAt ? ". Last synced " + new Date(syncedAt * 1000).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "");
}
// The morning run (the daily timer, src/timer.ts): the Daily button says whether it's on and when, with a
// dot when its last run failed; its popover says how that run went and the next, and turns it on, moves it
// or turns it off. Only when served and the server offers it (/api/timer).
const dailyBox = document.querySelector(".daily-box");
const dailyButton = dailyBox.querySelector(".daily");
const dailyPop = dailyBox.querySelector(".daily-pop");
let timer = null;
let timerBusy = false;
let timerError = "";
let typedAt = null; // a time typed in the popover, kept while it's redrawn
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function when(seconds) {
  const d = new Date(seconds * 1000);
  const near = (shift) => { const n = new Date(); n.setDate(n.getDate() + shift); return n.toDateString(); };
  const name = d.toDateString() === near(0) ? "today" : d.toDateString() === near(-1) ? "yesterday" :
    d.toDateString() === near(1) ? "tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return name + " " + clock(seconds);
}
const took = (seconds) => (seconds < 90 ? seconds + " s" : Math.round(seconds / 60) + " min");
const shortDay = (day) => new Date(day + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
let timerDrawn = "";
function drawDaily() {
  if (!timer) return;
  timerDrawn = JSON.stringify(timer);
  const failed = Boolean(timer.on && timer.last && !timer.last.ok && !timer.running);
  dailyButton.hidden = false;
  dailyButton.classList.toggle("off", !timer.on);
  dailyButton.classList.toggle("failed", failed);
  dailyButton.classList.toggle("running", timer.running);
  dailyButton.querySelector("span").textContent = timer.on ? "Daily " + timer.at : "Daily: off";
  dailyButton.title = !timer.available ? "The morning run isn't available here" : timer.running ? "The morning run is under way" :
    failed ? "The last morning run failed" : timer.on ? "Every morning at " + timer.at + ": sync, then make the missing days" :
    "The morning run is off: days are made only when you ask";
  if (dailyPop.hidden) return;
  let html;
  if (!timer.available) {
    html = "<p><strong>The morning run can't be set up here.</strong></p>" +
      '<p class="small">It needs systemd user timers (Linux). Run <code>pnpm daily</code> yourself instead, or make days from the calendar.</p>';
  } else {
    html = timer.on ? "<p><strong>Every morning at " + esc(timer.at) + "</strong></p>" :
      "<p><strong>The morning run is off.</strong> Days are made only when you ask: Sync, or Make in the calendar.</p>";
    html += '<p class="small">' + (timer.on ? "Syncs" : "Turned on, it syncs") + " the archive, then makes the past week's missing days, written by " + esc(timer.by) + ".</p>";
    const last = timer.last;
    if (timer.on) {
      if (timer.running && last) html += "<p>Running now, since " + when(last.started) + ".</p>";
      else if (last && last.ok) {
        html += "<p>Last run " + when(last.started) + ": done" + (last.ended ? " in " + took(last.ended - last.started) : "") + ", " +
          (last.made.length ? "made " + last.made.map(shortDay).join(", ") : "nothing was missing") + ".</p>";
      } else if (last) {
        html += '<p class="bad">Last run ' + when(last.started) + " failed" + (last.ended ? " after " + took(last.ended - last.started) : "") +
          (last.made.length ? " (it made " + last.made.map(shortDay).join(", ") + ")" : "") + ".</p>" +
          (last.log && last.log.length ? "<pre></pre>" : "");
      } else html += "<p>Not run since it was turned on.</p>";
      if (timer.next && !timer.running) html += "<p>Next: " + when(timer.next) + ".</p>";
    }
    const at = typedAt || timer.at || "07:00";
    html += '<div class="daily-set"><input type="time" value="' + esc(at) + '" aria-label="At what time"' + (timerBusy ? " disabled" : "") + ">" +
      '<button type="button" class="go" data-daily="on"' + (timerBusy || (timer.on && at === timer.at) ? " disabled" : "") + ">" +
      (timer.on ? "Change time" : "Turn on") + "</button>" +
      (timer.on ? '<button type="button" class="off-button" data-daily="off"' + (timerBusy ? " disabled" : "") + ">Turn off</button>" : "") +
      "</div>";
    if (timerError) html += '<p class="bad error"></p>';
    html += '<p class="note">It runs while you\\'re logged in; a morning missed (off or asleep) runs once the computer is back.</p>';
  }
  dailyPop.innerHTML = html;
  // the log and the error as text (they can quote anything)
  const log = dailyPop.querySelector("pre");
  if (log) log.textContent = timer.last.log.join("\\n");
  const error = dailyPop.querySelector(".error");
  if (error) error.textContent = timerError;
}
function loadTimer() {
  return fetch("/api/timer").then((response) => (response.ok ? response.json() : null)).then((status) => {
    if (!status) return;
    // redrawn only when something changed, and not under the cursor of someone setting a time
    timer = status;
    if (JSON.stringify(status) === timerDrawn || dailyPop.contains(document.activeElement)) return;
    drawDaily();
    if (!calendar.hidden) drawCalendar();
  }).catch(() => {});
}
function openDaily(open) {
  dailyPop.hidden = !open;
  dailyButton.setAttribute("aria-expanded", String(open));
  if (!open) { typedAt = null; timerError = ""; return; }
  drawDaily();
  loadTimer();
}
async function setTimer(on) {
  const field = dailyPop.querySelector("input");
  const at = field ? field.value : "07:00";
  timerBusy = true; timerError = ""; drawDaily();
  try {
    const response = await fetch("/api/timer", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(on ? { on: true, at: at } : { on: false }) });
    if (!response.ok) throw new Error((await response.text()).trim());
    timer = await response.json();
    typedAt = null;
  } catch (error) { timerError = String(error.message || error); }
  timerBusy = false;
  drawDaily();
  if (!calendar.hidden) drawCalendar();
}
dailyButton.addEventListener("click", () => openDaily(dailyPop.hidden));
dailyPop.addEventListener("click", (event) => {
  const button = event.target.closest("[data-daily]");
  if (button) setTimer(button.dataset.daily === "on");
});
dailyPop.addEventListener("input", (event) => {
  if (event.target.matches("input[type=time]")) {
    typedAt = event.target.value;
    const go = dailyPop.querySelector('[data-daily="on"]');
    if (go && timer && timer.on) go.disabled = timerBusy || !typedAt || typedAt === timer.at;
  }
});
document.addEventListener("click", (event) => {
  if (!dailyPop.hidden && !event.composedPath().includes(dailyBox)) openDaily(false);
});
// how the morning went, kept current: often while it runs and the popover is open, else now and then
setInterval(() => { if (timer && (!dailyPop.hidden || timer.running)) loadTimer(); }, 15000);
setInterval(() => { if (timer) loadTimer(); }, 300000);

let listening = false;
function loadDays() {
  return fetch("/api/days").then((response) => (response.ok ? response.json() : null)).then((info) => {
    if (!info) return;
    makeable = info.archived; madeBy = info.by; today = info.today; partial = info.partial || partial;
    syncedAt = info.synced;
    // the desktop app's version, small beside the name
    const name = document.querySelector("h1");
    if (info.version && !name.querySelector(".version")) {
      const small = document.createElement("small");
      small.className = "version";
      small.textContent = info.version;
      name.append(" ", small);
    }
    canMake = Boolean(info.jobs);
    syncButton.hidden = !canMake;
    showSynced();
    if (canMake) loadTimer();
    showRemake();
    for (const d of info.made) if (!days.includes(d)) days.push(d);
    days.sort();
    findSteps();
    updateSteps();
    if (!calendar.hidden) drawCalendar();
    if (listening) return;
    listening = true;
    jobsChanged(info.jobs);
    const events = new EventSource("/api/events");
    events.onmessage = (event) => { try { jobsChanged(JSON.parse(event.data).jobs); } catch {} };
  }).catch(() => {});
}
if (location.protocol === "http:" || location.protocol === "https:") loadDays();

// A day made before it was over: make it again (so far, or whole now that it's over), when the server can.
let canMake = false;
function showRemake() {
  const remake = document.querySelector(".remake");
  if (!remake || !canMake) return;
  remake.textContent = date === today ? "Make it again" : "Make the whole day";
  remake.hidden = false;
}
document.addEventListener("click", (event) => {
  if (event.target.closest(".remake")) startJob(date);
});

// Switching days in place, when served: the other day's page is fetched and its content swapped in, with a
// short fade; the header, the calendar, the jobs and the chat (still answering, if it was) stay. The address
// follows, so Back and Forward work. Opened from disk (no fetch there), a day is a page load as before.
const served = location.protocol === "http:" || location.protocol === "https:";
let going = 0;
let heading = null; // the day asked for, until it's shown
// The slide (a view transition) where the browser has them and motion isn't reduced; else a plain fade.
const calm = matchMedia("(prefers-reduced-motion: reduce)");
async function goTo(day, push) {
  if (!served) { location.href = dayUrl(day); return; }
  const url = new URL("../" + day + "/index.html", location.href);
  const mine = ++going;
  heading = day;
  const main = document.querySelector("main");
  // dimmed only if the other day is slow to come (locally it's there before anyone would see it)
  const dim = setTimeout(() => main.classList.add("leaving"), 120);
  openCalendar(false);
  let page = null;
  try {
    const response = await fetch(url);
    if (response.ok) page = new DOMParser().parseFromString(await response.text(), "text/html");
  } catch {}
  clearTimeout(dim);
  if (mine !== going) return; // another day was asked for meanwhile
  const next = page && page.querySelector("main");
  if (!next) { location.href = url.href + "#" + current; return; }
  const earlier = page.documentElement.dataset.date < date;
  const swap = () => {
    if (mine === going) heading = null;
    date = page.documentElement.dataset.date;
    document.documentElement.dataset.date = date;
    document.title = page.title;
    pick.textContent = page.querySelector(".pick").textContent;
    document.querySelector(".tabs").innerHTML = page.querySelector(".tabs").innerHTML;
    document.querySelector(".ask-day").dataset.context = page.querySelector(".ask-day").dataset.context;
    main.replaceWith(next);
    sources = [...document.querySelectorAll(".source")];
    tabs = [...document.querySelectorAll(".tab")];
    if (!days.includes(date)) { days.push(date); days.sort(); }
    findSteps();
    show(current, false);
    showRemake();
    if (chat) for (const button of document.querySelectorAll(".ask")) button.hidden = false;
    if (push) history.pushState(null, "", url.pathname + "#" + current);
    else history.replaceState(null, "", url.pathname + "#" + current);
    scrollTo(0, 0);
  };
  main.classList.remove("leaving");
  if (document.startViewTransition && !calm.matches) {
    document.documentElement.dataset.going = earlier ? "earlier" : "later";
    const transition = document.startViewTransition(swap);
    transition.finished.finally(() => {
      if (mine === going) delete document.documentElement.dataset.going;
    });
  } else {
    next.classList.add("entering");
    swap();
    setTimeout(() => next.classList.remove("entering"), 20);
  }
}
// links to a day (the arrows, the calendar, "open it"): in place; a click with a modifier still opens a tab
document.addEventListener("click", (event) => {
  if (!served || event.defaultPrevented || event.button !== 0) return;
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest("a[href]");
  if (!link) return;
  const url = new URL(link.getAttribute("href"), location.href);
  const day = /^\\/(\\d{4}-\\d{2}-\\d{2})\\/index\\.html$/.exec(url.pathname);
  if (url.origin !== location.origin || !day) return;
  event.preventDefault();
  if (day[1] !== date) goTo(day[1], true);
});
window.addEventListener("popstate", () => {
  const day = /\\/(\\d{4}-\\d{2}-\\d{2})\\/index\\.html$/.exec(location.pathname);
  if (day && day[1] !== date) goTo(day[1], false);
  else show(location.hash.slice(1), false);
});

let saved = null;
try { saved = localStorage.getItem("digest-tab"); } catch {}
show(location.hash.slice(1) || saved, false);
document.addEventListener("click", (event) => {
  const t = event.target.closest(".tab");
  if (!t) return;
  event.preventDefault(); show(t.dataset.tab, true); history.replaceState(null, "", "#" + t.dataset.tab); scrollTo(0, 0);
});
`;
