// The shape every plain template shares: a greeting, the text, and our sign-off. Kept on its
// own so the template sets can share it. The greeting is decided here, by code, for templates
// and the LLM drafter alike: "Hi Priya," for a person, "Hello FlowFix Plumbing Ltd," for a
// company, and a plain "Hello," when all we have is a stand-in like "The landlord".

import { CONTRACTOR_ROLE, UNKNOWN_NAME } from "../core/roles";
import type { DraftedMessage, DraftFacts } from "./draft-types";

export const SIGN_OFF = "Dwelly Property Team";
const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr"]);
/** Names that only say what someone is, not who: never a first name. */
const GENERIC_NAMES = new Set([UNKNOWN_NAME, "landlord", "tenant", "contractor", "unknown"]);
const GENERIC_GREETING = "Hello,";

export type Template = (facts: DraftFacts) => DraftedMessage;

/** The problem as a phrase to name it inside a sentence: the summary without its full stop. */
export function about(facts: DraftFacts): string {
  return facts.issueSummary.trim().replace(/[.!]+$/, "");
}

/** Sentences joined into one paragraph between the greeting and the sign-off. */
export function lines(facts: DraftFacts, ...sentences: (string | undefined)[]): string {
  const body = sentences.filter((sentence) => sentence !== undefined).join(" ");
  return letter(facts, [body]);
}

/** Paragraphs between the greeting and the sign-off; empty ones are left out. */
export function letter(facts: DraftFacts, paragraphs: (string | undefined)[]): string {
  const kept = paragraphs.filter((paragraph) => paragraph !== undefined && paragraph !== "");
  return [facts.greeting, ...kept, SIGN_OFF].join("\n\n");
}

/** How a message to this person opens. */
export function greetingFor(name: string, role: string): string {
  const trimmed = name.trim();
  if (isGeneric(trimmed)) {
    return GENERIC_GREETING;
  }
  if (role === CONTRACTOR_ROLE) {
    return `Hello ${trimmed},`;
  }
  const [first = trimmed] = trimmed.split(/\s+/);
  const titled = TITLES.has(first.toLowerCase().replace(".", ""));
  return `Hi ${titled ? trimmed : first},`;
}

/** "The landlord", "Landlord", our "there" stand-in: a role or a placeholder, not a name. */
function isGeneric(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === "" || lower.startsWith("the ") || GENERIC_NAMES.has(lower);
}
