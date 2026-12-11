import { describe, expect, it } from "vitest";
import { worldDbPath } from "./world-db-path";

const WORLD = {
  dataDir: "data",
  worldUrl: "http://world.test",
  worldToken: "token-a",
  dryRun: false,
};

describe("worldDbPath", () => {
  it("gives the same path for the same url and token", () => {
    expect(worldDbPath(WORLD)).toBe(worldDbPath({ ...WORLD }));
  });

  it("gives a different path when the token changes (a reset world starts clean)", () => {
    expect(worldDbPath({ ...WORLD, worldToken: "token-b" })).not.toBe(worldDbPath(WORLD));
  });

  it("puts a 12-hex-char world key inside the data dir and never the token itself", () => {
    const path = worldDbPath(WORLD);

    expect(path).toMatch(/^data\/world-[0-9a-f]{12}\.db$/);
    expect(path).not.toContain("token-a");
  });

  it("keeps a dry run in its own file, so going live starts from a clean database", () => {
    const live = worldDbPath(WORLD);
    const dry = worldDbPath({ ...WORLD, dryRun: true });

    expect(dry).toBe(live.replace(/\.db$/, "-dry.db"));
  });
});
