import { describe, expect, it } from "vitest";
import {
  OUR_CLASS,
  PALETTE_SIZE,
  personClass,
  personColours,
  recipientClass,
} from "./person-colours";

const ids = (count: number): string[] => Array.from({ length: count }, (_, i) => `actor-${i}`);

describe("personColours", () => {
  it("gives the same tints for the same order of people", () => {
    const order = ["tenant", "contractor-a", "landlord", "contractor-b"];

    expect(personColours(order)).toEqual(personColours([...order]));
    expect(personColours(order).get("tenant")).toEqual({ tint: 0, pattern: 0 });
    expect(personColours(order).get("contractor-b")).toEqual({ tint: 3, pattern: 0 });
  });

  it("gives each person a distinct tint up to the palette size", () => {
    const colours = [...personColours(ids(PALETTE_SIZE)).values()];

    expect(new Set(colours.map((colour) => colour.tint)).size).toBe(PALETTE_SIZE);
    expect(colours.every((colour) => colour.pattern === 0)).toBe(true);
  });

  it("cycles the tints beyond the palette and changes the border pattern instead", () => {
    const colours = personColours(ids(PALETTE_SIZE + 2));

    expect(colours.get(`actor-${PALETTE_SIZE}`)).toEqual({ tint: 0, pattern: 1 });
    expect(personClass(colours.get("actor-0"))).toBe("person-0");
    expect(personClass(colours.get(`actor-${PALETTE_SIZE}`))).toBe("person-0 pattern-1");
  });

  it("keeps the first tint of a person who appears again", () => {
    const colours = personColours(["tenant", "landlord", "tenant"]);

    expect(colours.size).toBe(2);
    expect(colours.get("tenant")).toEqual({ tint: 0, pattern: 0 });
  });

  it("never gives a person our own neutral tint", () => {
    const colours = [...personColours(ids(PALETTE_SIZE * 5)).values()];

    const classes = colours.flatMap((colour) => personClass(colour).split(" "));
    expect(classes).not.toContain(OUR_CLASS);
  });

  it("marks someone we never coloured, and our messages' recipient, with their own classes", () => {
    const colours = personColours(ids(PALETTE_SIZE + 1));

    expect(personClass(undefined)).toBe("person-none");
    expect(recipientClass(colours.get("actor-2"))).toBe("to-person-2");
    expect(recipientClass(colours.get(`actor-${PALETTE_SIZE}`))).toBe("to-person-0 to-pattern-1");
    expect(recipientClass(undefined)).toBe("to-person-none");
  });
});
