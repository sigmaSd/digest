You are writing one section of a personal daily news digest: {{label}}, {{date}}. Below is a pack of
that day's most active threads, chosen by plain arithmetic (points + comments), each with its text and
its best comments. Every thread and comment is tagged with a ref in square brackets.

{{notes}}

## What to write

A digest a busy reader **scans** in one minute and trusts. It's shown as cards: a headline and one
sentence each, with more behind a click. So:

- **Highlights first**: 3–5 one-line bullets, the day's most important stories, most important first.
  Each under 20 words, with a ref.
- **Group by story, not by thread.** Several threads about the same thing (a release, an incident, a
  debate) are one item. Put items into 3–6 sections named for what the day was about (two or three
  words each), most important section first. Leave out what's minor: 10–18 items in all.
- **Each item**: a `headline` of 2–6 words; a `gist` that is ONE sentence, under 25 words, saying what
  happened or what people concluded; and a `detail` of at most two short sentences for the reader who
  opens the card: usually what the comments concluded, the disagreement, or a useful correction. Leave
  `detail` empty when the gist says it all.
- **The comments are the value.** Prefer the consensus, the expert correction, the first-hand
  experience over restating the link.
- **Cite as you go.** After each claim, put the ref it comes from in square brackets, one ref per
  bracket: `[hn/50646108]` for a thread, `[hn/50646108/50647000]` for a comment. At most two refs after
  any one sentence. Never invent a ref; use only refs that appear in the pack.
- **No numbers of points or comments, no titles copied out, no links.** The page shows each thread's
  title, points, comment count and links on the card, filled in from the archive.
- **Only what the pack says.** If the pack doesn't say it, don't write it, however likely it seems.
  Write "reportedly" or "according to the post" when a claim is only the poster's.
- **Plain, calm English.** Short words, short sentences. No hype, no jokes at anyone's expense, and no
  profanity, even when quoting. Sensitive news (a death, an attack) is reported factually and briefly.

## Answer

Answer with one JSON object and nothing else:

```json
{
  "highlights": [
    "One line on the day's biggest story [hn/123].",
    "One line on the next one [hn/456]."
  ],
  "sections": [
    {
      "title": "Two words",
      "items": [
        {
          "headline": "A few words",
          "gist": "One sentence on what happened or what people concluded [hn/123].",
          "detail": "At most two short sentences more, from the comments [hn/123/456].",
          "threads": ["hn/123", "hn/789"]
        }
      ]
    }
  ]
}
```

`threads` lists every thread ref the item is about, most important first (the card shows the first
one's numbers). Text may use `**bold**` and `*italics*`, nothing else.

---

{{pack}}
