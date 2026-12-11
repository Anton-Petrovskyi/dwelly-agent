import { describe, expect, it } from "vitest";
import { readOptions } from "./options";

describe("api docs options", () => {
  it("defaults to port 8088 and the local sim", () => {
    expect(readOptions([], {})).toEqual({
      port: 8088,
      target: "http://localhost:4010",
      token: undefined,
    });
  });

  it("takes WORLD_URL and WORLD_TOKEN from env, and --target over WORLD_URL", () => {
    const env = { WORLD_URL: "https://world.example/", WORLD_TOKEN: "t" };
    expect(readOptions([], env).target).toBe("https://world.example");
    expect(readOptions(["--target", "http://localhost:9"], env).target).toBe("http://localhost:9");
    expect(readOptions([], env).token).toBe("t");
  });
});
