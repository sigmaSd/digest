// What the model hands back for one source and one day, and the checks it has to pass before it's shown.
// The model writes prose and cites refs (`[hn/50646108]`, `[hn/50646108/50647000]`); it never writes a
// title, a number or a link: the page fills those in from the archive. A ref the pack didn't contain is
// flagged on the page, not dropped silently.

/** One story of the day: the takeaway in one sentence, more on demand, and the threads it covers. */
export type Item = { headline: string; gist: string; detail: string; threads: string[] };

export type Section = { title: string; items: Item[] };

/** The day in a few one-line highlights, then themed sections of items. */
export type Summary = { highlights: string[]; sections: Section[] };

/** Everything inside square brackets that looks like a ref (several may share brackets). */
const BRACKETS =
  /\[([a-z]+\/[A-Za-z0-9]+(?:\/[A-Za-z0-9]+)?(?:\s*[,;]\s*[a-z]+\/[A-Za-z0-9]+(?:\/[A-Za-z0-9]+)?)*)\]/g;

/** The refs cited in a piece of text, in order. */
export function citedRefs(text: string): string[] {
  const refs: string[] = [];
  for (const match of text.matchAll(BRACKETS)) refs.push(...match[1]!.split(/\s*[,;]\s*/));
  return refs;
}

/** Splits text into plain runs and ref groups, for the page to link. */
export function splitCitations(text: string): ({ text: string } | { refs: string[] })[] {
  const parts: ({ text: string } | { refs: string[] })[] = [];
  let last = 0;
  for (const match of text.matchAll(BRACKETS)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ refs: match[1]!.split(/\s*[,;]\s*/) });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/**
 * The model's answer → a Summary. Tolerates a code fence or a sentence around the JSON; throws when there
 * is no usable JSON, with the start of the answer to show what came back. Also reads the first format
 * (a `lede` and items with one `text`), so older days still render.
 */
export function parseSummary(answer: string): Summary {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error(`no JSON in the answer: ${answer.slice(0, 300)}`);
  let raw: unknown;
  try {
    raw = JSON.parse(answer.slice(start, end + 1));
  } catch (error) {
    throw new Error(`the answer's JSON doesn't parse (${(error as Error).message}): ${answer.slice(0, 300)}`);
  }
  const value = raw as { highlights?: unknown; lede?: unknown; sections?: unknown };
  const highlights = Array.isArray(value.highlights)
    ? value.highlights.map(String)
    : typeof value.lede === "string"
      ? [value.lede]
      : null;
  if (highlights === null || !Array.isArray(value.sections)) {
    throw new Error(
      `the answer isn't a summary (needs "highlights" and "sections"): ${answer.slice(0, 300)}`,
    );
  }
  type RawItem = { headline?: unknown; gist?: unknown; detail?: unknown; text?: unknown; threads?: unknown };
  type RawSection = { title?: unknown; items?: unknown };
  return {
    highlights,
    sections: (value.sections as RawSection[]).map((section) => ({
      title: text(section?.title),
      items: (Array.isArray(section?.items) ? (section.items as RawItem[]) : []).map((item) => {
        const [gist, detail] =
          typeof item?.gist === "string"
            ? [item.gist, typeof item.detail === "string" ? item.detail : ""]
            : firstSentence(text(item?.text));
        return {
          headline: text(item?.headline),
          gist,
          detail,
          threads: Array.isArray(item?.threads) ? item.threads.map(String) : [],
        };
      }),
    })),
  };
}

/** A string field, or "" when the model put something else there. */
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Splits off the first sentence (citations that follow it stay with it). */
function firstSentence(text: string): [string, string] {
  const match = /^(.+?[.!?](?:\s*\[[^\]]+\])*)\s+(?=[A-Z])/s.exec(text);
  return match ? [match[1]!, text.slice(match[0].length)] : [text, ""];
}

/** Every piece of text the model wrote. */
function texts(summary: Summary): string[] {
  return [
    ...summary.highlights,
    ...summary.sections.flatMap((section) => section.items.flatMap((item) => [item.gist, item.detail])),
  ];
}

/** Refs the summary uses (in text or as an item's threads) that the pack didn't contain. */
export function unknownRefs(summary: Summary, known: Set<string>): string[] {
  const used = [
    ...texts(summary).flatMap(citedRefs),
    ...summary.sections.flatMap((section) => section.items.flatMap((item) => item.threads)),
  ];
  return [...new Set(used.filter((ref) => !known.has(ref)))];
}

/** Every thread ref the summary covers, for the "not in the digest" list. */
export function coveredThreads(summary: Summary): Set<string> {
  const refs = [
    ...texts(summary).flatMap(citedRefs),
    ...summary.sections.flatMap((section) => section.items.flatMap((item) => item.threads)),
  ];
  return new Set(refs.map((ref) => ref.split("/").slice(0, 2).join("/")));
}
