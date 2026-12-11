// Where a case is in its journey: the stages it passed through, the one it is in, and the ones
// still expected on the normal path. The cases list's stage popover and the conversation's
// progress line both use it, so they always agree. Moves are checked against the stage machine
// (src/core/stages.ts), so "next" never lists a stage the case could not reach.

import { isStage, type Stage, transition } from "../../core/stages";

export type StageJourney = {
  previous: string[];
  current: string;
  /** Stages still expected on the normal path; empty when the journey has ended. */
  next: string[];
  /** A terminal or side-path stage: nothing more is expected. */
  ended: boolean;
};

/** The usual road of a repair, in order. Side stages (clarifying, in_progress, …) are off it. */
const NORMAL_PATH: readonly Stage[] = [
  "new",
  "triage",
  "selecting_contractor",
  "awaiting_acceptance",
  "awaiting_quote",
  "awaiting_landlord",
  "scheduling",
  "scheduled",
  "resolved",
  "closed",
];

/** Stages where the journey ends: done, handed to the emergency services, or a side path. */
const JOURNEY_ENDS: readonly string[] = [
  "closed",
  "escalated_external",
  "out_of_scope",
  "self_fix_guidance",
  "deferred_cosmetic",
  "improvement_request",
];

/** `passed` is every stage the case moved into, in order, usually ending with `current`. */
export function stageJourney(passed: string[], current: string): StageJourney {
  const endsWithCurrent = passed.at(-1) === current;
  const previous = endsWithCurrent ? passed.slice(0, -1) : passed;
  const ended = JOURNEY_ENDS.includes(current);
  return { previous, current, next: ended ? [] : expectedNext(current), ended };
}

/** The normal-path stages after `current`, each one a move the stage machine allows. */
function expectedNext(current: string): string[] {
  if (!isStage(current)) {
    return [];
  }
  const start = NORMAL_PATH.indexOf(current) + 1; // 0 when the case is off the normal path
  const next: Stage[] = [];
  let from = current;
  for (const stage of NORMAL_PATH.slice(start)) {
    if (transition(from, stage).ok) {
      next.push(stage);
      from = stage;
    }
  }
  return next;
}
