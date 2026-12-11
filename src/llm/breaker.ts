// A circuit breaker for the model. During an outage every call costs a timeout and a retry, so
// after BREAKER_FAILURES failed understanding calls in a row it opens: no model calls at all
// for BREAKER_OPEN_MS of wall time (an outage is wall time, whatever the sim's speed), then one
// probe call decides whether to close or open again. It lives with the model adapter because it
// guards every model call (understanding and drafting); the agent decides what waiting means.

export const BREAKER_FAILURES = 5;
export const BREAKER_OPEN_MS = 60_000;

/** `allowed: false`: try again at `retryAtMs`; the outage began `outageMs` of wall time ago. */
export type Permit = { allowed: true } | { allowed: false; retryAtMs: number; outageMs: number };
type BreakerChange = "opened" | "closed";

export type Breaker = {
  /** May an understanding call go out now? After the open period, once: the probe. */
  permit: () => Permit;
  /** Records a call's result; says when that opened or closed the breaker. */
  record: (ok: boolean) => BreakerChange | undefined;
  /** Open or probing: drafting uses the plain templates instead of the model. */
  isOpen: () => boolean;
};

type State = {
  failures: number;
  openedAtMs: number | undefined;
  outageSinceMs: number | undefined;
  probing: boolean;
};

export function createBreaker(now: () => number): Breaker {
  const state: State = {
    failures: 0,
    openedAtMs: undefined,
    outageSinceMs: undefined,
    probing: false,
  };
  return {
    permit: () => permitAt(state, now()),
    record: (ok) => (ok ? recordSuccess(state) : recordFailure(state, now())),
    isOpen: () => state.openedAtMs !== undefined,
  };
}

function permitAt(state: State, nowMs: number): Permit {
  const { openedAtMs, outageSinceMs } = state;
  if (openedAtMs === undefined || outageSinceMs === undefined) {
    return { allowed: true };
  }
  const outageMs = nowMs - outageSinceMs;
  const reopensAtMs = openedAtMs + BREAKER_OPEN_MS;
  if (nowMs < reopensAtMs) {
    return { allowed: false, retryAtMs: reopensAtMs, outageMs };
  }
  if (state.probing) {
    return { allowed: false, retryAtMs: nowMs + BREAKER_OPEN_MS, outageMs };
  }
  state.probing = true;
  return { allowed: true };
}

function recordSuccess(state: State): BreakerChange | undefined {
  const wasOpen = state.openedAtMs !== undefined;
  state.failures = 0;
  state.openedAtMs = undefined;
  state.outageSinceMs = undefined;
  state.probing = false;
  return wasOpen ? "closed" : undefined;
}

/** A failed probe opens it again at once; otherwise the BREAKER_FAILURES-th failure in a row. */
function recordFailure(state: State, nowMs: number): BreakerChange | undefined {
  state.failures += 1;
  const failedProbe = state.probing;
  state.probing = false;
  if (!failedProbe && state.failures < BREAKER_FAILURES) {
    return undefined;
  }
  state.openedAtMs = nowMs;
  state.outageSinceMs ??= nowMs;
  return "opened";
}
