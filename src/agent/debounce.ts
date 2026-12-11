// People type one thought per message: "hi", "my", "kitchen tap", "won't stop dripping". Each
// one sent to the model alone costs a call and gets a reply that misses the point, so a
// sender's messages are held until they have been quiet for QUIET_WINDOW_SIM_MS (never longer
// than MAX_HOLD_SIM_MS after the first), then understood as one message, joined in order. A
// fragment that names a hazard releases its group at once. Held state is just "not processed
// yet" on the event rows, so a restart mid-hold loses nothing; quiet is judged in sim time.

import { safetyKeywordRisk } from "../core/safety-keywords";
import { messageText, readableText } from "./conversation";
import type { StoredEvent } from "./event-store";

export const QUIET_WINDOW_SIM_MS = 20_000;
export const MAX_HOLD_SIM_MS = 60_000;
const MESSAGE_RECEIVED = "message.received";

export type HoldWindows = { quietSimMs: number; maxHoldSimMs: number };
export const FRAGMENT_HOLD: HoldWindows = {
  quietSimMs: QUIET_WINDOW_SIM_MS,
  maxHoldSimMs: MAX_HOLD_SIM_MS,
};

/** Why a group goes now: a later fragment closed it, quiet, the hold limit, or a hazard. */
type Release = "closed" | "quiet" | "max_hold" | "safety";

/** One unit of work: an event, or a sender's fragments merged into one message (`event`). */
export type WorkItem = { event: StoredEvent; members: StoredEvent[]; release?: Release };

type Now = { nowMs: number; simNowMs: number; hold: HoldWindows };

/** What to process now, in feed order of each item's first event. */
export function dueWork(pending: readonly StoredEvent[], now: Now): WorkItem[] {
  const singles = pending.filter((event) => !isFragment(event) && retryDue(event, now.nowMs));
  const items: WorkItem[] = singles.map((event) => ({ event, members: [event] }));
  for (const fragments of bySender(pending.filter(isFragment)).values()) {
    items.push(...dueGroups(fragments, now));
  }
  return items.sort((a, b) => firstCursor(a) - firstCursor(b));
}

/** At least one event: a group always has a first fragment. */
type Group = [StoredEvent, ...StoredEvent[]];

/** The messages of one sender, split where they went quiet or the hold limit was reached. */
function fragmentGroups(fragments: readonly StoredEvent[], hold: HoldWindows): Group[] {
  const groups: Group[] = [];
  for (const event of fragments) {
    const current = groups.at(-1);
    if (current === undefined || startsNewGroup(current, event, hold)) {
      groups.push([event]);
    } else {
      current.push(event);
    }
  }
  return groups;
}

function dueGroups(fragments: readonly StoredEvent[], now: Now): WorkItem[] {
  const groups = fragmentGroups(fragments, now.hold);
  return groups.flatMap((members, index) => {
    const isLast = index === groups.length - 1;
    const release = isLast ? releaseOf(members, now) : "closed";
    const due = release !== undefined && members.every((event) => retryDue(event, now.nowMs));
    return due ? [{ event: mergedEvent(members), members, release }] : [];
  });
}

function startsNewGroup(group: Group, event: StoredEvent, hold: HoldWindows): boolean {
  const wentQuiet = event.simMs - lastOf(group).simMs >= hold.quietSimMs;
  return wentQuiet || event.simMs - group[0].simMs >= hold.maxHoldSimMs;
}

/** Why the newest group may go now, or undefined while it is still being held. */
function releaseOf(group: Group, { simNowMs, hold }: Now): Release | undefined {
  if (group.some((event) => safetyKeywordRisk(readableText(event.payload)) !== undefined)) {
    return "safety";
  }
  if (simNowMs - lastOf(group).simMs >= hold.quietSimMs) {
    return "quiet";
  }
  return simNowMs - group[0].simMs >= hold.maxHoldSimMs ? "max_hold" : undefined;
}

/**
 * The group as one message: the first event's id (so its keys and traces stay stable as more
 * fragments arrive), the last one's time, the bodies joined in order.
 */
function mergedEvent(group: Group): StoredEvent {
  const [first] = group;
  if (group.length === 1) {
    return first;
  }
  const last = lastOf(group);
  const attempts = Math.max(...group.map((event) => event.attempts));
  const payload = mergedPayload(group);
  return { ...first, simMs: last.simMs, occurredAt: last.occurredAt, payload, attempts };
}

/** Every key the fragments carry (a later one wins), the first subject, the bodies joined. */
function mergedPayload(group: Group): Record<string, unknown> {
  const payloads = group.map((event) => event.payload);
  const texts = payloads.map((payload) => messageText(payload));
  const subject = texts.find((text) => text.subject !== undefined)?.subject;
  const body = texts.map((text) => text.body).join("\n");
  return { ...Object.assign({}, ...payloads), subject, body };
}

function lastOf(group: Group): StoredEvent {
  return group[group.length - 1] ?? group[0];
}

function isFragment(event: StoredEvent): boolean {
  return event.type === MESSAGE_RECEIVED && event.actorId !== null;
}

function bySender(fragments: readonly StoredEvent[]): Map<string, StoredEvent[]> {
  const groups = new Map<string, StoredEvent[]>();
  for (const event of fragments) {
    const key = event.actorId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  return groups;
}

function retryDue(event: StoredEvent, nowMs: number): boolean {
  return event.retryAt === null || Date.parse(event.retryAt) <= nowMs;
}

function firstCursor(item: WorkItem): number {
  return item.members[0]?.cursor ?? item.event.cursor;
}
