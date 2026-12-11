// "ok", "thanks", 👍, the sim's "Thanks, Sam here. Noted.": a message that only acknowledges
// needs no model to read it, and it is a large share of a quiet day's traffic. Matching is by
// tokens, so any word outside the vocabulary (a time, a "but", a question) sends the message to
// the model. A short reply is not always a thank-you, though: "ok" to an approval request is
// the approval, so a sender we are waiting on is never filtered. Pure: no IO.

import { isReplySubject, wordsOf } from "./message-words";
import type { Stage } from "./stages";

/** Words that only acknowledge. Any other word means there may be content: not filtered. */
const ACKNOWLEDGEMENT_WORDS = new Set([
  "ok",
  "okay",
  "thanks",
  "thank",
  "thankyou",
  "ta",
  "cheers",
  "noted",
  "got",
  "it",
  "perfect",
  "great",
  "lovely",
  "brilliant",
  "received",
  "understood",
  "appreciated",
  "many",
]);
/** Words that pad an acknowledgement without adding to it. */
const FILLER_WORDS = new Set(["here", "you", "very", "much", "all", "so", "thats"]);
/** Emoji that say "ok" on their own; every other emoji is dropped. */
const ACKNOWLEDGEMENT_EMOJI = /👍|🙏|👌|✅/gu;
/** "ok?" asks something: a question is never just an acknowledgement. */
const QUESTION_MARK = /[?？]/;

/**
 * Who we may be waiting on, by role: the landlord for an approval, a contractor to accept,
 * quote, give or confirm a visit time, anyone else (the reporter) for answers or a slot.
 */
const AWAITED_STAGES: Readonly<Record<string, readonly Stage[]>> = {
  landlord: ["awaiting_landlord"],
  contractor: ["awaiting_acceptance", "awaiting_quote", "scheduling", "scheduled"],
};
const REPORTER_AWAITED_STAGES: readonly Stage[] = ["clarifying", "scheduling"];

type Message = { subject?: string; body: string };

/** True when the message only acknowledges: at least one acknowledgement word and nothing else. */
export function isAcknowledgementOnly(message: Message, senderName = ""): boolean {
  const { subject } = message;
  const subjectSaysNothing =
    subject === undefined || isReplySubject(subject) || onlyAcknowledges(subject, senderName);
  return subjectSaysNothing && onlyAcknowledges(message.body, senderName);
}

/** True when a case of the sender's is waiting on a decision or an answer from them. */
export function awaitsSender(role: string, stagesOfTheirCases: readonly Stage[]): boolean {
  const awaited = AWAITED_STAGES[role] ?? REPORTER_AWAITED_STAGES;
  return stagesOfTheirCases.some((stage) => awaited.includes(stage));
}

function onlyAcknowledges(text: string, senderName: string): boolean {
  if (QUESTION_MARK.test(text)) {
    return false;
  }
  const own = new Set(wordsOf(senderName));
  const words = wordsOf(text.replace(ACKNOWLEDGEMENT_EMOJI, " ok "));
  const meaningful = words.filter((word) => !own.has(word) && !FILLER_WORDS.has(word));
  return meaningful.length > 0 && meaningful.every((word) => ACKNOWLEDGEMENT_WORDS.has(word));
}
