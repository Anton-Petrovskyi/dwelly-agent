import { describe, expect, it } from "vitest";
import { greetingFor } from "./draft-lines";

describe("greetings", () => {
  it("greets a person by first name, keeping a title with the full name", () => {
    expect(greetingFor("Priya Shah", "tenant")).toBe("Hi Priya,");
    expect(greetingFor("Mr Hughes", "landlord")).toBe("Hi Mr Hughes,");
  });

  it("never greets a generic name or a stand-in as if it were a first name", () => {
    expect(greetingFor("The landlord", "landlord")).toBe("Hello,");
    expect(greetingFor("Landlord", "landlord")).toBe("Hello,");
    expect(greetingFor("there", "tenant")).toBe("Hello,");
  });

  it("greets a contractor's company by its full name", () => {
    expect(greetingFor("FlowFix Plumbing Ltd", "contractor")).toBe("Hello FlowFix Plumbing Ltd,");
    expect(greetingFor("Bright Spark Electrical", "contractor")).toBe(
      "Hello Bright Spark Electrical,",
    );
  });
});
