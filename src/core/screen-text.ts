// Inbound text is cleaned by code before anything reads it: control and zero-width characters
// can hide text from a person reading the trace while the model still sees it, and a message of
// any length would cost us tokens. The db keeps the full text; only the model's copy is cut.
// Pure: no IO.

/** The most characters of one message (or one merged burst) the model is shown. */
export const MAX_MODEL_CHARS = 4000;

const TAB = 0x09;
const NEWLINE = 0x0a;
const CARRIAGE_RETURN = 0x0d;
/** [from, to] code point ranges that are dropped: control characters and invisible ones. */
const DROPPED_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x1f], // C0 controls (tab, newline and carriage return are kept, below)
  [0x7f, 0x9f], // DEL and C1 controls
  [0x200b, 0x200f], // zero-width space, joiners, left-to-right / right-to-left marks
  [0x202a, 0x202e], // bidi embeddings and overrides
  [0x2060, 0x2064], // word joiner and invisible operators
  [0xfeff, 0xfeff], // byte-order mark / zero-width no-break space
];
const KEPT_WHITESPACE = new Set([TAB, NEWLINE, CARRIAGE_RETURN]);

export function sanitiseText(text: string): string {
  return Array.from(text)
    .filter((char) => !isDropped(char.codePointAt(0) ?? 0))
    .join("");
}

type ModelText = { text: string; truncated: boolean };

export function truncateForModel(text: string): ModelText {
  if (text.length <= MAX_MODEL_CHARS) {
    return { text, truncated: false };
  }
  return { text: text.slice(0, MAX_MODEL_CHARS), truncated: true };
}

function isDropped(code: number): boolean {
  if (KEPT_WHITESPACE.has(code)) {
    return false;
  }
  return DROPPED_RANGES.some(([from, to]) => code >= from && code <= to);
}
