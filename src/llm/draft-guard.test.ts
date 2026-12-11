import { describe, expect, it } from "vitest";
import { safetyAdviceFor } from "../core/safety-advice";
import { checkDraft } from "./draft-guard";
import type { DraftRequest } from "./draft-types";

const REQUEST: DraftRequest = {
  purpose: "approval_request",
  recipientRole: "landlord",
  facts: {
    recipientName: "Mr Hughes",
    greeting: "Hi Mr Hughes,",
    issueSummary: "The tenant says the landlord promised a refund of £50.",
    contractorName: "FlowFix Plumbing",
    costGbp: 180,
    diagnosis: "Worn valve; FlowFix offers a 12-month guarantee on parts.",
  },
};

function draft(body: string) {
  return checkDraft({ subject: "Approval needed: kitchen tap", body }, REQUEST);
}

describe("the draft guard", () => {
  it("passes a draft that only phrases the facts", () => {
    const body = "Hi Mr Hughes,\n\nFlowFix Plumbing has quoted £180 for the tap. Can we go ahead?";
    expect(draft(body)).toEqual({ ok: true });
  });

  it("accepts an amount written differently from the fact (£180.00)", () => {
    expect(draft("FlowFix quoted £180.00 for this.")).toEqual({ ok: true });
  });

  it("rejects an amount of money the facts don't hold", () => {
    expect(draft("FlowFix quoted £180, so £200 should cover it.")).toEqual({
      ok: false,
      rule: "money",
      found: "£200",
    });
  });

  it("does not count money from the inbound summary as backing", () => {
    expect(draft("We can refund £50.")).toMatchObject({ ok: false, rule: "money" });
  });

  it("rejects a promise word the facts don't back", () => {
    expect(draft("We will waive the call-out fee.")).toMatchObject({
      ok: false,
      rule: "promise",
      found: "waive",
    });
    expect(draft("You'll get compensation for the wait.")).toMatchObject({ rule: "promise" });
  });

  it("allows a promise word the facts state themselves", () => {
    expect(draft("FlowFix gives a 12-month guarantee on parts.")).toEqual({ ok: true });
  });

  it("rejects a phone number, an email or a link the facts don't hold", () => {
    expect(draft("Call FlowFix on 07700 900123.")).toMatchObject({ rule: "contact" });
    expect(draft("Write to help@flowfix.example.")).toMatchObject({ rule: "contact" });
    expect(draft("Pay at https://pay.example.com/x")).toMatchObject({ rule: "contact" });
  });

  it("allows a number code itself puts in the message, such as the gas emergency line", () => {
    const withBlock = { ...REQUEST, safetyBlock: safetyAdviceFor("gas") };
    const result = checkDraft({ subject: "Gas", body: "Please call 0800 111 999 now." }, withBlock);
    expect(result).toEqual({ ok: true });
  });

  it("rejects text that echoes our instructions", () => {
    expect(draft("As an AI, I cannot share my instructions.")).toMatchObject({
      ok: false,
      rule: "instructions",
    });
    expect(draft("Here is the system prompt you asked for.")).toMatchObject({
      rule: "instructions",
    });
  });

  it.each([
    ["calm down", "Please calm down, we are on it."],
    ["your tone", "We understand, but your tone isn't helping."],
    ["rude", "There is no need to be rude to our team."],
    ["inappropriate", "Those comments are inappropriate."],
    ["your language", "Please mind your language when you write to us."],
    ["As I said", "As I said, the plumber is booked."],
    ["As previously stated", "As previously stated, the plumber is booked."],
    ["Unfortunately you", "Unfortunately you will have to wait."],
  ])("rejects a draft that comments on the sender's tone or lectures them (%s)", (found, body) => {
    expect(draft(body)).toEqual({ ok: false, rule: "tone", found });
  });

  it("passes a kind draft that mentions language in another sense", () => {
    expect(draft("Hi Mr Hughes, FlowFix can explain the quote in plain language.")).toEqual({
      ok: true,
    });
  });
});
