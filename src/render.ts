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

export type Page = { date: string; generated: number; sources: SourcePage[] };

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
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Digest · ${escape(page.date)}</title>
<style>${STYLE}</style>
</head>
<body>
<header class="top">
  <div class="wrap bar">
    <h1>Digest <span class="date">${escape(day)}</span></h1>
    <nav class="tabs">${tabs}</nav>
  </div>
</header>
<main class="wrap">
${page.sources.map(renderSource).join("\n")}
<footer>Made ${escape(generated)} from the local archive. Threads are chosen by points + comments, not by the model;
the model writes the sentences, and every number, title and link comes from the archive.</footer>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

type Context = { source: SourcePage; byRef: Map<string, Thread>; comments: Map<string, PackedComment> };

function renderSource(source: SourcePage): string {
  const byRef = new Map<string, Thread>(source.threads.map((thread) => [thread.ref, thread]));
  const comments = new Map<string, PackedComment>();
  for (const candidate of source.candidates) {
    for (const comment of candidate.picked) {
      comments.set(comment.ref, comment);
      for (const reply of comment.children) comments.set(reply.ref, reply);
    }
  }
  const context = { source, byRef, comments };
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
  return `<article class="card">
    <h4>${escape(mask(item.headline))}</h4>
    <p class="gist">${prose(item.gist, context)}</p>
    ${facts}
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
h1 .date { color: var(--muted); font-weight: 400; margin-left: .35rem; }
.tabs { display: flex; gap: .25rem; padding: .2rem; border-radius: 999px; background: var(--surface);
  border: 1px solid var(--line); }
.tab { text-decoration: none; font-size: .88rem; padding: .25rem .8rem; border-radius: 999px; color: var(--muted); }
.tab[aria-current="page"] { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.source { padding: 1.25rem 0 1rem; scroll-margin-top: 4rem; }
.stats { margin: 0 0 .6rem; font-size: .8rem; color: var(--muted); }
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
.facts { margin: auto 0 0; padding-top: .35rem; font-size: .8rem; color: var(--muted); }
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
`;

// Tabs: one source at a time, chosen by the URL's #hash, else the last one viewed, else the first. Without
// script, both sources simply show one after the other.
const SCRIPT = `
const sources = [...document.querySelectorAll(".source")];
const tabs = [...document.querySelectorAll(".tab")];
function show(name, remember) {
  if (!sources.some((s) => s.dataset.source === name)) name = sources[0].dataset.source;
  for (const s of sources) s.hidden = s.dataset.source !== name;
  for (const t of tabs) {
    if (t.dataset.tab === name) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
  }
  if (remember) { try { localStorage.setItem("digest-tab", name); } catch {} }
}
let saved = null;
try { saved = localStorage.getItem("digest-tab"); } catch {}
show(location.hash.slice(1) || saved, false);
for (const t of tabs) t.addEventListener("click", (event) => {
  event.preventDefault(); show(t.dataset.tab, true); history.replaceState(null, "", "#" + t.dataset.tab); scrollTo(0, 0);
});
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
`;
