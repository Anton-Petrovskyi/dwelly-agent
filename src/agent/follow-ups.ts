// When a reply would only repeat itself, and how pressed or upset a sender already is. A
// worried tenant may send "?", "HELLO??" and "any news?" within seconds; the debounce
// (debounce.ts) already reads such a burst as one message. What is left here: a status update is
// sent at most once per actor per stage per STATUS_UPDATE_GAP_SIM_MS, since nothing has changed
// in between; priority demands are counted per stage per PRIORITY_WINDOW_SIM_MS
// (src/core/priority-demand.ts); and an empathy line is written once per actor per stage.

import type { Stage } from "../core/stages";
import type { Queryable } from "../db/client";
import { countSentSince, hadEmpathyLine } from "./case-store";
import type { StoredEvent } from "./event-store";

/** A status update is not repeated within this much sim time while the stage stays the same. */
const STATUS_UPDATE_GAP_SIM_MS = 30 * 60_000;
/** Priority demands are answered once calmly, then plainly, then by a person, per sim-day. */
const PRIORITY_WINDOW_SIM_MS = 24 * 60 * 60_000;
/** Replies that say where the case stands. */
const STATUS_PURPOSES = ["case_update", "priority_acknowledged", "priority_status"];
const PRIORITY_PURPOSES = ["priority_acknowledged", "priority_status"];

type About = { caseId: string; stage: Stage };
/** The message being answered: who sent it, and when in sim time. */
type Sent = Pick<StoredEvent, "actorId" | "simMs">;

export function holdStatusUpdate(db: Queryable, event: Sent, about: About): boolean {
  if (event.actorId === null) {
    return false;
  }
  const sinceSimMs = event.simMs - STATUS_UPDATE_GAP_SIM_MS;
  const recent = { ...about, actorId: event.actorId, sinceSimMs, purposes: STATUS_PURPOSES };
  return countSentSince(db, recent) > 0;
}

/** What the policy needs to answer pressure and upset: replies so far, empathy already shown. */
export function pressureFacts(db: Queryable, event: Sent, about: About) {
  if (event.actorId === null) {
    return { priorityReplies: 0, empathyShown: false };
  }
  const inStage = { ...about, actorId: event.actorId };
  const sinceSimMs = event.simMs - PRIORITY_WINDOW_SIM_MS;
  const recent = { ...inStage, sinceSimMs, purposes: PRIORITY_PURPOSES };
  return { priorityReplies: countSentSince(db, recent), empathyShown: hadEmpathyLine(db, inStage) };
}
