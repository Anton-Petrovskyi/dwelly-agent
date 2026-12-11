// No sender, and no flood of senders, can run up the model bill: each sender gets at most
// SENDER_MODEL_CALLS_PER_HOUR understanding calls per sim-hour (a screened-out attack counts as
// one), and everyone together at most MODEL_CALLS_PER_HOUR. It also says whether a sender
// already had a given code-written reply within a window, so each is sent once. Pure counting
// over the intake log's rows, in sim time: no IO, no clock.

export const SENDER_MODEL_CALLS_PER_HOUR = 20;
export const MODEL_CALLS_PER_HOUR = 300;
export const THROTTLE_WINDOW_SIM_MS = 60 * 60_000;

/**
 * `model_call`: an understanding call; `screened_out`: an attack that never reached the model;
 * the rest are code-written replies (attack, throttle, safety while throttled, a message not
 * meant for us, a greeting or hours question), which never count toward the throttle.
 */
export type IntakeKind =
  | "model_call"
  | "screened_out"
  | "screen_reply"
  | "throttle_reply"
  | "safety_reply"
  | "not_for_us_reply"
  | "greeting_reply";

export type IntakeEntry = { actorId: string | null; kind: IntakeKind; simMs: number };
export type ThrottleReason = "SENDER_THROTTLED" | "GLOBAL_MODEL_BUDGET";

/** A message from `actorId` at `simMs`. */
type Sender = { actorId: string | null; simMs: number };

const SENDER_COUNTED: readonly IntakeKind[] = ["model_call", "screened_out"];

/** Why this sender's message may not reach the model now, or undefined when it may. */
export function throttleReason(
  log: readonly IntakeEntry[],
  sender: Sender,
): ThrottleReason | undefined {
  const recent = log.filter((entry) => inWindow(entry, sender.simMs, THROTTLE_WINDOW_SIM_MS));
  const theirs = recent.filter(
    (entry) => entry.actorId === sender.actorId && SENDER_COUNTED.includes(entry.kind),
  );
  if (sender.actorId !== null && theirs.length >= SENDER_MODEL_CALLS_PER_HOUR) {
    return "SENDER_THROTTLED";
  }
  const calls = recent.filter((entry) => entry.kind === "model_call");
  return calls.length >= MODEL_CALLS_PER_HOUR ? "GLOBAL_MODEL_BUDGET" : undefined;
}

type Reply = Sender & { kind: IntakeKind; windowMs: number };

/** Did this sender get this kind of code-written reply within the window before `simMs`? */
export function repliedWithin(log: readonly IntakeEntry[], reply: Reply): boolean {
  return log.some(
    (entry) =>
      entry.kind === reply.kind &&
      entry.actorId === reply.actorId &&
      inWindow(entry, reply.simMs, reply.windowMs),
  );
}

/** Since `windowMs` before `simMs`; an entry stamped later still counts (it was logged first). */
function inWindow(entry: IntakeEntry, simMs: number, windowMs: number): boolean {
  return entry.simMs > simMs - windowMs;
}
