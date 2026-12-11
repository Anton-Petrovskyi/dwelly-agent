// A small agent for the message tests: the real handlers and processing over an in-memory db and
// a queue-only outbox, with an understander scripted per message body. Messages are handled as
// they come unless a test asks for the real fragment hold. Nothing calls the network or a model.

import type { HoldWindows } from "../agent/debounce";
import { storeBatch } from "../agent/event-store";
import { agentHandlers } from "../agent/handlers";
import type { Understander } from "../agent/message-handler";
import { processPending } from "../agent/process";
import { createBreaker } from "../llm/breaker";
import { templateDrafter } from "../llm/draft";
import type { UnderstandInput } from "../llm/prompts/message";
import type { UnderstandResult } from "../llm/understand";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "./fake-model";
import { fakeOutbox, fixedDirectory, NO_HOLD, silentLogger, testConfig, worldEvent } from "./fakes";

export const PROMPT = {
  systemVersion: "triage-test",
  systemHash: "abc",
  user: "<inbound_message …>",
};

export const NOT_UNDERSTOOD: UnderstandResult = {
  ok: false,
  error: "APICallError: Service unavailable",
  model: "fake-model",
  latencyMs: 2500,
  attempts: 2,
  prompt: PROMPT,
};

export function understood(value: Understanding): UnderstandResult {
  const usage = { inputTokens: 100, outputTokens: 20, totalTokens: 120 };
  return {
    ok: true,
    value,
    model: "fake-model",
    latencyMs: 1200,
    usage,
    attempts: 1,
    prompt: PROMPT,
  };
}

/** Answers each message by its body; records what it was given. */
export function scripted(
  byBody: Record<string, UnderstandResult>,
  fallback = understood(LEAK_UNDERSTANDING),
) {
  const inputs: UnderstandInput[] = [];
  const understand: Understander = async (input) => {
    inputs.push(input);
    return byBody[input.body] ?? fallback;
  };
  return { understand, inputs };
}

export function messageAgent(understand: Understander, hold: HoldWindows = NO_HOLD) {
  const setup = fakeOutbox([], { emptyDb: true });
  const handlers = agentHandlers({
    understand,
    draft: templateDrafter,
    breaker: createBreaker(setup.clock.now),
    directory: fixedDirectory(),
    costNorms: new Map(),
  });
  const config = testConfig();
  const deps = { ...setup, logger: silentLogger, config, now: setup.clock.now, hold, handlers };
  const deliver = async (...events: ReturnType<typeof worldEvent>[]) => {
    const last = events.at(-1)?.cursor ?? 0;
    storeBatch(setup.db, { events, nextCursor: last }, setup.clock.now());
    await processPending(deps);
  };
  const retry = () => processPending(deps);
  /** This agent's handlers over another agent's db: a restart on the same file. */
  const processOn = (other: Pick<typeof deps, "db" | "outbox" | "now">) =>
    processPending({ ...deps, ...other });
  return { db: setup.db, deliver, retry, processOn, clock: setup.clock, outbox: setup.outbox };
}

/** Event `evt_<cursor>` from `actor` with this payload. */
export function message(cursor: number, actor: object, payload: Record<string, unknown>) {
  return worldEvent(`evt_${cursor}`, cursor, { actor, payload });
}
