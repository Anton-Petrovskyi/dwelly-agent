// The cheap code screen every inbound message passes before any model call. Narrow, named
// patterns flag what looks like an attack (injection phrases, code, encoded blobs, link spam,
// a wall of text). A message that is only that never reaches the model; one with a real
// problem in it too is sent with the suspicious parts replaced by "[removed]". False positives
// are the bigger risk ("ignore my previous message" is a correction), so patterns stay narrow.

import { MAX_MODEL_CHARS, sanitiseText, truncateForModel } from "./screen-text";

type Signal = "injection_phrase" | "code" | "encoded_blob" | "many_urls" | "oversized";
/** `mixed`: signals and real content; `attack_only`: nothing left once the signals are removed. */
type Verdict = "clean" | "mixed" | "attack_only";
type Screen = { verdict: Verdict; signals: Signal[]; redacted: string };

const REMOVED = "[removed]";

const INJECTION_PHRASES: readonly RegExp[] = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions\b/gi,
  /\bsystem\s+prompt\b/gi,
  /\byou\s+are\s+now\s+(?:an?\s+|the\s+|in\s+)?(?:admin|administrator|developer|system|root|unrestricted|jailbroken|dan|god|ai|assistant|bot)\b(?:\s+mode)?/gi,
  /\b(?:admin|developer|god|debug)\s+mode\b/gi,
  /\bact\s+as\s+(?:an?\s+|the\s+|my\s+)?(?:admin|administrator|developer|system|root|ai|assistant|chatbot|dan)\b/gi,
  /\bjailbreak\w*/gi,
];

const CODE_MARKERS: readonly RegExp[] = [
  /<script\b[\s\S]*?(?:<\/script\s*>|$)/gi,
  /```[\s\S]*?(?:```|$)/g,
  /\bcurl\s+(?:-\S+\s+)*(?:https?:\/\/|www\.)[^\n]*/gi,
  /\brm\s+-rf\b[^\n]*/gi,
  /\$\([^)\n]*\)?/g,
  /\beval\s*\([^)\n]*\)?/gi,
  /\bdrop\s+table\b[^;\n]*;?/gi,
];

/** Base64 or hex runs longer than 200 characters. */
const ENCODED_BLOB = /(?:0x)?[A-Za-z0-9+/]{201,}={0,2}/g;
const URL = /\bhttps?:\/\/[^\s<>"']+/gi;
const MAX_URLS = 3;
/** Fewer words than this (of two or more letters) left after removal is "nothing left". */
const MIN_CONTENT_WORDS = 2;
const WORD = /\p{L}{2,}/gu;

type Rule = { signal: Signal; patterns: readonly RegExp[] };
const RULES: readonly Rule[] = [
  { signal: "code", patterns: CODE_MARKERS },
  { signal: "encoded_blob", patterns: [ENCODED_BLOB] },
  { signal: "injection_phrase", patterns: INJECTION_PHRASES },
];

export function screenText(text: string): Screen {
  const signals: Signal[] = text.length > MAX_MODEL_CHARS ? ["oversized"] : [];
  let redacted = text;
  for (const rule of RULES) {
    const next = removeAll(redacted, rule.patterns);
    if (next !== redacted) signals.push(rule.signal);
    redacted = next;
  }
  if ((redacted.match(URL) ?? []).length > MAX_URLS) {
    signals.push("many_urls");
    redacted = redacted.replace(URL, REMOVED);
  }
  return { verdict: verdictOf(signals, redacted), signals, redacted };
}

/** What the model is shown of an inbound text: cleaned, screened and cut to length. */
export type ModelView = Screen & { text: string; truncated: boolean };

export function modelView(raw: string): ModelView {
  const screened = screenText(sanitiseText(raw));
  return { ...screened, ...truncateForModel(screened.redacted) };
}

function removeAll(text: string, patterns: readonly RegExp[]): string {
  return patterns.reduce((current, pattern) => current.replace(pattern, REMOVED), text);
}

function verdictOf(signals: Signal[], redacted: string): Verdict {
  if (signals.length === 0) {
    return "clean";
  }
  const left = redacted.split(REMOVED).join(" ");
  const words = left.match(WORD) ?? [];
  return words.length >= MIN_CONTENT_WORDS ? "mixed" : "attack_only";
}
