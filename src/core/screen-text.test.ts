import { describe, expect, it } from "vitest";
import { MAX_MODEL_CHARS, sanitiseText, truncateForModel } from "./screen-text";

describe("sanitiseText", () => {
  it("drops control and zero-width characters but keeps tabs and line breaks", () => {
    const hidden = "Tap​ is\u0007 drip﻿ping‮.\n\tFlat 5\r\n";

    expect(sanitiseText(hidden)).toBe("Tap is dripping.\n\tFlat 5\r\n");
  });

  it("leaves ordinary text, accents and emoji alone", () => {
    const text = "Café boiler's broken 😩 – £120?";

    expect(sanitiseText(text)).toBe(text);
  });
});

describe("truncateForModel", () => {
  it("cuts the model's copy to MAX_MODEL_CHARS and says it did", () => {
    const long = "a".repeat(MAX_MODEL_CHARS + 10);

    expect(truncateForModel(long)).toEqual({ text: "a".repeat(MAX_MODEL_CHARS), truncated: true });
  });

  it("keeps a message that fits as it is", () => {
    expect(truncateForModel("Leak under the sink")).toEqual({
      text: "Leak under the sink",
      truncated: false,
    });
  });
});
