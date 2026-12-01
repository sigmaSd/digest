// The page shows titles and comment excerpts word for word from the archive; the reader asked for no
// profanity, so the common swear words are masked on display ("s***"). The archive keeps the originals.
// A short list of unambiguous words on purpose: a clever filter would mangle names (Dick, Scunthorpe).

const WORDS = /\b(?:motherfuck\w*|fuck\w*|bullshit\w*|shit\w*|asshole\w*|bitch\w*|cunt\w*|wtf)\b/gi;

/** Keeps the first letter, stars the rest. */
export function mask(text: string): string {
  return text.replace(WORDS, (word) => word[0] + "*".repeat(word.length - 1));
}
