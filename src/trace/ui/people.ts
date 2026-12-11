// The people on a case page and the legend that names their colours. The conversation thread
// fixes the order, and all three views of the case share it, so a person keeps one colour
// whichever view is open.

import type { ConversationItem } from "./conversation-types";
import { type Html, html } from "./html";
import { OUR_CLASS, type PersonColour, personClass } from "./person-colours";
import type { EventRow } from "./queries";

/** `label` reads "FlowFix Plumbing Ltd (contractor)", or the bare id when we never learnt a name. */
type Person = { id: string; label: string };

const UNKNOWN_SENDER = "unknown";
const OUR_LABEL = "Dwelly (us)";

/** The key a sender is coloured by: their actor id, else their name. */
export function senderId(event: Pick<EventRow, "actorId" | "actorName">): string {
  return event.actorId ?? event.actorName ?? UNKNOWN_SENDER;
}

/** Everyone who writes in the thread or is written to, in the order they first appear. */
export function casePeople(items: ConversationItem[]): Person[] {
  const people = new Map<string, Person>();
  for (const item of items) {
    const person = personOf(item);
    if (person !== undefined && !people.has(person.id)) {
      people.set(person.id, person);
    }
  }
  return [...people.values()];
}

function personOf(item: ConversationItem): Person | undefined {
  if (item.kind === "in") {
    return { id: item.actorId, label: `${item.name} (${item.role})` };
  }
  return item.kind === "out" ? { id: item.toId, label: item.to } : undefined;
}

type LegendInput = {
  people: Person[];
  colours: Map<string, PersonColour>;
  /** Adds our own entry when we wrote at least one message. */
  weWrote: boolean;
};

/** One line: a swatch, then the name, for each person and for us. */
export function legendView({ people, colours, weWrote }: LegendInput): Html | string {
  const entries = people.map((person) =>
    legendEntry(personClass(colours.get(person.id)), person.label),
  );
  if (weWrote) {
    entries.push(legendEntry(OUR_CLASS, OUR_LABEL));
  }
  if (entries.length === 0) {
    return "";
  }
  const separated = entries.map((entry, index) => (index === 0 ? entry : html` · ${entry}`));
  return html`<p class="legend"><span class="legend-title">Who is who:</span> ${separated}</p>`;
}

function legendEntry(classes: string, label: string): Html {
  return html`<span class="who ${classes}"><span class="swatch" aria-hidden="true"></span>${label}</span>`;
}
