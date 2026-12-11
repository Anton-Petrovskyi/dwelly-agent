import { describe, expect, it } from "vitest";
import { readTraceArgs, traceCommand } from "./args";

describe("trace command line", () => {
  it("reads an id, --json and --db <path>", () => {
    expect(readTraceArgs(["--db", "/tmp/run/world.db", "evt_7", "--json"])).toEqual({
      id: "evt_7",
      json: true,
      surprises: false,
      db: "/tmp/run/world.db",
    });
  });

  it("reads --surprises", () => {
    expect(readTraceArgs(["--surprises", "--db", "/tmp/run/world.db"])).toMatchObject({
      id: undefined,
      surprises: true,
      db: "/tmp/run/world.db",
    });
  });

  it("accepts the command the scenario runner prints for its temporary db", () => {
    const printed = traceCommand("/tmp/dwelly-smoke/world-abc.db", "evt_1");
    const args = printed.replace(/^bun run trace /, "").split(" ");

    expect(readTraceArgs(args)).toEqual({
      id: "evt_1",
      json: false,
      surprises: false,
      db: "/tmp/dwelly-smoke/world-abc.db",
    });
  });
});
