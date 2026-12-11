import { describe, expect, it } from "vitest";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import { understandingSchema, understandingSchemaFor } from "./understanding";

const DIRECTORY = ["electrician", "plumber"];

describe("understanding schema", () => {
  it("accepts a complete understanding with optional mentions left out", () => {
    expect(understandingSchemaFor(DIRECTORY).parse(LEAK_UNDERSTANDING)).toEqual(LEAK_UNDERSTANDING);
  });

  it("parses what the model says about cost, approval, cap, slot and cancellation", () => {
    const mentions = {
      cost_gbp: 220,
      approval: "cap",
      cap_gbp: 150,
      slot_text: "Tuesday 9-12",
      cancellation: false,
    };

    const parsed = understandingSchemaFor(DIRECTORY).parse({ ...LEAK_UNDERSTANDING, mentions });

    expect(parsed.mentions).toEqual(mentions);
  });

  it("accepts only a trade from the directory, or null", () => {
    const schema = understandingSchemaFor(DIRECTORY);

    expect(schema.safeParse({ ...LEAK_UNDERSTANDING, trade: null }).success).toBe(true);
    expect(schema.safeParse({ ...LEAK_UNDERSTANDING, trade: "roofer" }).success).toBe(false);
  });

  it("accepts a trade the live directory adds, with no code change", () => {
    const schema = understandingSchemaFor([...DIRECTORY, "roofer"]);

    expect(schema.safeParse({ ...LEAK_UNDERSTANDING, trade: "roofer" }).success).toBe(true);
  });

  it("accepts any trade name when the directory could not be read", () => {
    const schema = understandingSchemaFor([]);

    expect(schema.safeParse({ ...LEAK_UNDERSTANDING, trade: "roofer" }).success).toBe(true);
  });

  it("rejects more than 3 questions and an urgency off the scale", () => {
    const schema = understandingSchemaFor(DIRECTORY);
    const questions = ["Where?", "When?", "How much?", "Who?"];

    expect(schema.safeParse({ ...LEAK_UNDERSTANDING, missing_info: questions }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...LEAK_UNDERSTANDING, urgency: "critical" }).success).toBe(false);
  });

  it("rejects a misspelt key in a scenario fixture", () => {
    const { urgency, ...rest } = LEAK_UNDERSTANDING;

    expect(understandingSchema.safeParse({ ...rest, urgancy: urgency }).success).toBe(false);
  });
});
