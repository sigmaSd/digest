// Hacker News text comes as a small subset of HTML: `<p>` between paragraphs (never closed), links, `<i>`,
// `<pre><code>` and entities. Stored as Markdown-ish plain text instead, like Reddit's, so the archive reads
// the same from both sources (for people, for an agent, and for the digest's prompt).

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** HN's HTML → plain text with Markdown links, emphasis and code blocks. */
export function htmlToText(html: string): string {
  const text = html
    .replace(
      /<pre><code>([\s\S]*?)<\/code><\/pre>/g,
      (_, code: string) => `\n\n\`\`\`\n${code.trimEnd()}\n\`\`\`\n\n`,
    )
    .replace(/<p>/g, "\n\n")
    // Still encoded here: both sides compare as HN wrote them, and the one decode below covers the result.
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, (_, href: string, label: string) =>
      link(href, stripTags(label)),
    )
    .replace(/<\/?i>/g, "*");
  return decode(stripTags(text))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** HN shows long URLs cut short ("https://example.com/a/very/lo..."); that label is just the URL. */
function link(href: string, label: string): string {
  const shown = label.replace(/\.\.\.$/, "");
  return href.startsWith(shown) ? href : `[${label}](${href})`;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] === "#") {
      const code =
        name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
    }
    return NAMED[name.toLowerCase()] ?? entity;
  });
}
