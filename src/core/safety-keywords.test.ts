import { describe, expect, it } from "vitest";
import { safetyKeywordRisk } from "./safety-keywords";

describe("safetyKeywordRisk", () => {
  it.each([
    ["I can smell gas in the kitchen", "gas"],
    ["there's a gas leak by the meter", "gas"],
    ["it smells strongly of gas", "gas"],
    ["The CO alarm keeps going off", "health"],
    ["I think it's carbon monoxide", "health"],
    ["smoke coming out of the socket", "fire_electrical"],
    ["the plug was sparking", "fire_electrical"],
    ["there's a burning smell from the fuse box", "fire_electrical"],
    ["I got an electric shock off the switch", "fire_electrical"],
    ["water is dripping onto the socket", "water_near_electrics"],
    ["the light fitting is full of water", "water_near_electrics"],
    ["water pouring through the ceiling", "water_near_electrics"],
    ["the kitchen is flooding", "water_near_electrics"],
  ])("spots %j as %s", (text, risk) => {
    expect(safetyKeywordRisk(text)).toBe(risk);
  });

  it.each([
    "hi",
    "my kitchen tap won't stop dripping",
    "the gas bill is wrong",
    "my fridge is making a noise",
    "the boiler pressure is low",
  ])("finds no hazard in %j", (text) => {
    expect(safetyKeywordRisk(text)).toBeUndefined();
  });
});
