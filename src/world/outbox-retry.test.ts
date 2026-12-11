import { describe, expect, it } from "vitest";
import {
  CASE_BODY,
  CREATE_CASE_INTENT,
  fakeOutbox,
  outboxRows,
  PATCH_CASE_INTENT,
} from "../testing/fakes";
import type { OutboxIntent } from "./outbox-types";

const MESSAGE_INTENT: OutboxIntent = {
  kind: "send_message",
  idempotencyKey: "evt_1:send_message",
  request: { actorId: "tenant_1", body: { body: "On it" } },
  causedByEventId: "evt_1",
};

const RATE_LIMITED = { error: "rate_limited", hint: "retry in 1 seconds" };

function rateLimited(): Response {
  return Response.json(RATE_LIMITED, { status: 429 });
}

function serverError(): Response {
  return Response.json({ error: "internal" }, { status: 503 });
}

/** Runs one dispatch pass per wait, moving the clock on by `waitMs` before each. */
async function dispatchEvery(waitMs: number, passes: number, setup: ReturnType<typeof fakeOutbox>) {
  for (let pass = 0; pass < passes; pass += 1) {
    await setup.outbox.dispatchDue();
    setup.clock.advance(waitMs);
  }
}

describe("outbox retry budget", () => {
  it("does not count 429s toward a patch's 5-attempt cap: only ambiguous failures do", async () => {
    const replies = [rateLimited(), rateLimited(), rateLimited(), rateLimited(), serverError()];
    const setup = fakeOutbox([...replies, Response.json(CASE_BODY)]);
    setup.outbox.enqueue(PATCH_CASE_INTENT);

    await dispatchEvery(60_000, 6, setup);

    expect(outboxRows(setup.db)).toMatchObject([
      { status: "succeeded", attempts: 6, ambiguousFailures: 1 },
    ]);
  });

  it("fails a patch after its fifth ambiguous failure", async () => {
    const setup = fakeOutbox([1, 2, 3, 4, 5].map(serverError));
    setup.outbox.enqueue(PATCH_CASE_INTENT);

    await dispatchEvery(60_000, 5, setup);

    expect(outboxRows(setup.db)).toMatchObject([
      { status: "failed", attempts: 5, ambiguousFailures: 5 },
    ]);
  });
});

describe("outbox order (head of line)", () => {
  it("never lets a later row overtake an older one that is waiting to retry", async () => {
    const newer: OutboxIntent = {
      kind: "patch_case",
      idempotencyKey: "evt_3:patch_case",
      request: { body: { status: "resolved" } },
      caseId: "case_1",
    };
    const setup = fakeOutbox([serverError(), Response.json(CASE_BODY), Response.json(CASE_BODY)]);
    setup.outbox.enqueue(PATCH_CASE_INTENT);
    setup.outbox.enqueue(newer);

    await setup.outbox.dispatchDue();
    expect(setup.world.requests).toHaveLength(1);

    setup.clock.advance(1_000);
    await setup.outbox.dispatchDue();
    const sent = await Promise.all(setup.world.requests.map((request) => request.json()));
    expect(sent).toEqual([
      { status: "in_progress" },
      { status: "in_progress" },
      { status: "resolved" },
    ]);
  });

  it("does not let a row that ended unknown block the rows behind it", async () => {
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    const setup = fakeOutbox([timeout, Response.json(CASE_BODY)]);
    setup.outbox.enqueue(CREATE_CASE_INTENT);
    setup.outbox.enqueue(PATCH_CASE_INTENT);

    await setup.outbox.dispatchDue();

    expect(outboxRows(setup.db).map((row) => row.status)).toEqual(["unknown", "succeeded"]);
  });
});

describe("outbox responses", () => {
  it("classifies a 2xx whose body is not JSON by its status and keeps the body as text", async () => {
    const notJson = new Response("created!", {
      status: 201,
      headers: { "content-type": "application/json" },
    });
    const setup = fakeOutbox([notJson]);
    setup.outbox.enqueue(CREATE_CASE_INTENT);

    await setup.outbox.dispatchDue();

    expect(outboxRows(setup.db)).toMatchObject([
      { status: "succeeded", responseStatus: 201, responseBody: "created!" },
    ]);
  });

  it("stores an empty 2xx body as null", async () => {
    const setup = fakeOutbox([new Response(null, { status: 202 })]);
    setup.outbox.enqueue(MESSAGE_INTENT);

    await setup.outbox.dispatchDue();

    expect(outboxRows(setup.db)).toMatchObject([
      { status: "succeeded", responseStatus: 202, responseBody: null },
    ]);
  });

  it("retries a patch whose 502 body is an HTML page, keeping the page as text", async () => {
    const setup = fakeOutbox([new Response("<html>Bad gateway</html>", { status: 502 })]);
    setup.outbox.enqueue(PATCH_CASE_INTENT);

    await setup.outbox.dispatchDue();

    expect(outboxRows(setup.db)).toMatchObject([
      { status: "pending", responseStatus: 502, responseBody: "<html>Bad gateway</html>" },
    ]);
  });
});
