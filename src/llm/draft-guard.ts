// Code checks every model draft before it is queued: the model may only phrase the facts it
// was given. A draft is rejected if it names an amount of money, a phone number, an email
// address or a link the facts don't hold, promises something the facts don't back (a refund,
// compensation, a discount...), echoes our instructions, or comments on the sender's tone
// ("calm down", "your language", "as I said"). The caller then sends the purpose's
// template instead. Pure: the facts and code's fixed text are the only things "known".

import type { DraftedMessage, DraftRequest } from "./draft-types";

export type GuardRule = "money" | "promise" | "contact" | "instructions" | "tone";
export type GuardVerdict = { ok: true } | { ok: false; rule: GuardRule; found: string };

const MONEY = /£\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:gbp|pounds?)\b/gi;
const PROMISES = /\b(?:compensat\w*|refund\w*|guarantee\w*|free of charge|waive\w*|discount\w*)/gi;
const CONTACTS = [
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /\bhttps?:\/\/\S+|\bwww\.\S+/gi,
  /(?:\+44\s?|\b0)\d[\d\s-]{7,}\d\b/g,
];
const ECHOES = /system prompt|as an ai\b|my instructions|language model/gi;
/** Words that comment on the sender's tone, lecture or blame: we never mirror rudeness. */
const TONE = [
  /\bcalm down\b/i,
  /\byour tone\b/i,
  /\brude(?:ly|ness)?\b/i,
  /\binappropriate\b/i,
  /\b(?:your|such|this|that|abusive|offensive|foul|bad|strong) language\b|\blanguage (?:you|used)\b/i,
  /\bas i (?:said|mentioned)\b/i,
  /\bas (?:previously|already) stated\b/i,
  /\bunfortunately,? you\b/i,
];

export function checkDraft(draft: DraftedMessage, request: DraftRequest): GuardVerdict {
  const text = `${draft.subject}\n${draft.body}`;
  const known = knownText(request);
  const checks: [GuardRule, string | undefined][] = [
    ["instructions", text.match(ECHOES)?.[0]],
    ["tone", firstMatch(text, TONE)],
    ["money", unknownAmount(text, request)],
    ["promise", (text.match(PROMISES) ?? []).find((word) => !mentions(known, word))],
    ["contact", unknownContact(text, known)],
  ];
  for (const [rule, found] of checks) {
    if (found !== undefined) return { ok: false, rule, found };
  }
  return { ok: true };
}

/**
 * What code gave the model or adds itself: the policy's facts, safety text, notice, questions.
 * The one-line problem summary is left out: it is read from inbound text, so a sender's "the
 * landlord said £2,000 is fine" or "I want a refund" must not count as backing.
 */
function knownText(request: DraftRequest): string {
  const { issueSummary, recipientName, greeting, ...facts } = request.facts;
  const fixed = [request.safetyBlock, request.notice, ...(request.questions ?? [])];
  return [JSON.stringify(facts), ...fixed].join("\n").toLowerCase();
}

/** The first amount of money in the draft that the facts don't hold. */
function unknownAmount(text: string, request: DraftRequest): string | undefined {
  const allowed = new Set(knownAmounts(request));
  return (text.match(MONEY) ?? []).find((amount) => !allowed.has(amountOf(amount)));
}

function knownAmounts(request: DraftRequest): number[] {
  const { costGbp, quoteGbp, capGbp, normGbp } = request.facts;
  const numbers = [costGbp, quoteGbp, capGbp, normGbp].filter((n) => n !== undefined);
  const written = knownText(request).match(MONEY) ?? [];
  return [...numbers, ...written.map(amountOf)];
}

function amountOf(text: string): number {
  return Number(text.replace(/[^\d.]/g, ""));
}

/** The first phone number, email or link in the draft that code's text doesn't hold. */
function unknownContact(text: string, known: string): string | undefined {
  const knownDigits = known.replace(/\D/g, "");
  for (const pattern of CONTACTS) {
    for (const found of text.match(pattern) ?? []) {
      if (!isKnownContact(found, { known, knownDigits })) return found;
    }
  }
  return undefined;
}

/** Written in code's text, or (a phone number) the same digits however they are spaced. */
type Known = { known: string; knownDigits: string };

function isKnownContact(found: string, { known, knownDigits }: Known): boolean {
  if (mentions(known, found)) {
    return true;
  }
  const isPhone = !/[a-z@]/i.test(found);
  return isPhone && knownDigits.includes(found.replace(/\D/g, ""));
}

function firstMatch(text: string, patterns: readonly RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const found = text.match(pattern)?.[0];
    if (found !== undefined) return found;
  }
  return undefined;
}

function mentions(known: string, word: string): boolean {
  return known.includes(word.toLowerCase());
}
