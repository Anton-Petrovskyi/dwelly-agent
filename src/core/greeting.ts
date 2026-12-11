// "hello anybody here?", "what are your working hours?", "who do I call out of hours?": people
// open with these before they say what's wrong. The model would read them as nothing to act on
// ("what's wrong?") or off topic ("we only do repairs"), which is robotic or rude, and costs a
// call. Code recognises a message that is only one of these, by words as the acknowledgement
// filter does, and answers with a fixed, friendly text that invites the problem. Pure: no IO.

import { awaitsSender } from "./acknowledgement";
import { isReplySubject, wordsOf } from "./message-words";
import { CONTRACTOR_ROLE, LANDLORD_ROLE } from "./roles";
import { EMERGENCY_CONTACTS } from "./safety-advice";
import type { Stage } from "./stages";

export type GreetingKind = "greeting" | "service_hours" | "emergency_contact";

/** Opened by the code greeting with the sender's name ("Hi Ann,"), so no "Hi" of its own. */
export const GREETING_REPLY =
  "Yes, this is Dwelly maintenance. What's the problem at your home? A short description and a photo-friendly detail or two (where, since when) helps us move fast.";
export const HOURS_REPLY =
  "We're here 24/7 for repairs. Emergencies (gas smell, flooding, no heat in winter, electrics near water) are handled straight away at any time; anything else is booked at the next suitable slot. What's going on at your home?";

/** Words that make it a greeting or a presence check: "hi", "anyone there?". */
const GREETING_MARKERS = wordSet(
  "hi hello hey hiya helo hallo heya morning afternoon evening anybody anyone someone somebody there",
);
/** Words that make it a question about when we work. */
const HOURS_MARKERS = wordSet(
  "hours open opening working work closed weekend weekends saturday saturdays sunday sundays holiday holidays",
);
/** Words that make it about emergencies; "out of hours" is read as one word first. */
const EMERGENCY_MARKERS = wordSet("emergency emergencies urgent outofhours night");
/** An emergency word counts only in a question about whom to reach: "EMERGENCY!!" is not one. */
const CONTACT_WORDS = wordSet("who whos what whats how which call contact ring phone number");
/** Words that carry no content of their own. Any word outside every list goes to the model. */
const FILLER_WORDS = wordSet(
  "is are you your here around available still good dear team dwelly maintenance please can " +
    "help me i we this its do does when today tonight tomorrow now time times a an the at on " +
    "in of over during for to if should reach until late quick question guys all any",
);
const VOCABULARY = new Set([
  ...GREETING_MARKERS,
  ...HOURS_MARKERS,
  ...EMERGENCY_MARKERS,
  ...CONTACT_WORDS,
  ...FILLER_WORDS,
]);
const OUT_OF_HOURS = /\b(?:out[\s-]+of|after)[\s-]+hours\b/gi;

type Message = { subject?: string; body: string };

function wordSet(words: string): ReadonlySet<string> {
  return new Set(words.split(" "));
}

/** The kind when the message is only a greeting or a service question; undefined otherwise. */
export function greetingKind(message: Message, senderName = ""): GreetingKind | undefined {
  const { subject } = message;
  const subjectText = subject === undefined || isReplySubject(subject) ? "" : subject;
  const own = new Set(wordsOf(senderName));
  const words = [subjectText, message.body]
    .flatMap((text) => wordsOf(text.replace(OUT_OF_HOURS, " outofhours ")))
    .filter((word) => !own.has(word));
  if (words.length === 0 || !words.every((word) => VOCABULARY.has(word))) {
    return undefined;
  }
  return kindOf(words);
}

function kindOf(words: readonly string[]): GreetingKind | undefined {
  const has = (set: ReadonlySet<string>) => words.some((word) => set.has(word));
  if (has(EMERGENCY_MARKERS)) {
    return has(CONTACT_WORDS) ? "emergency_contact" : undefined;
  }
  if (has(HOURS_MARKERS)) {
    return "service_hours";
  }
  return has(GREETING_MARKERS) ? "greeting" : undefined;
}

/**
 * `reply`: the fixed text; `status_chaser`: the sender's open case gets the usual status
 * update; `model`: the model reads it as it would anything else.
 */
export type GreetingRoute = "reply" | "status_chaser" | "model";

type Sender = { role: string; openCaseStage: Stage | undefined };

/**
 * Landlords and contractors write about a job, so the model reads them. With an open case,
 * "hello?" chases it; but while that case waits on the sender's answer, or after the work is
 * reported done (where "hello?" may open "it's not fixed"), the model reads it.
 */
export function greetingRoute(kind: GreetingKind, sender: Sender): GreetingRoute {
  const { role, openCaseStage } = sender;
  if (role === LANDLORD_ROLE || role === CONTRACTOR_ROLE) {
    return "model";
  }
  if (openCaseStage === undefined) {
    return "reply";
  }
  if (openCaseStage === "resolved" || awaitsSender(role, [openCaseStage])) {
    return "model";
  }
  return kind === "greeting" ? "status_chaser" : "reply";
}

/** The reply's lines (after the code greeting), or none, and why. */
export type GreetingAnswer = { lines: string[] | undefined; reasons: string[] };

const ANSWERS: Readonly<Record<GreetingKind, { lines: string[]; reasons: string[] }>> = {
  greeting: { lines: [GREETING_REPLY], reasons: ["GREETING_REPLIED"] },
  service_hours: { lines: [HOURS_REPLY], reasons: ["SERVICE_HOURS_REPLIED"] },
  // Safety text opens the message, as everywhere else.
  emergency_contact: {
    lines: [EMERGENCY_CONTACTS, HOURS_REPLY],
    reasons: ["SERVICE_HOURS_REPLIED", "EMERGENCY_CONTACTS_GIVEN"],
  },
};

/** One greeting or hours reply per sender per window: a repeat gets none. */
export function answerGreeting(kind: GreetingKind, repliedRecently: boolean): GreetingAnswer {
  const { lines, reasons } = ANSWERS[kind];
  if (repliedRecently) {
    return { lines: undefined, reasons: [...reasons, "MESSAGE_BUDGET_EXHAUSTED"] };
  }
  return { lines, reasons };
}
