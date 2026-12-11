import { describe, expect, it } from "vitest";
import { demoPorts } from "./demo-ports";

describe("demoPorts", () => {
  it("puts showcase on the base port and the rest alphabetically after it", () => {
    const files = ["gas-leak.db", "showcase.db", "happy-path-full.db", "contractor-declines.db"];
    expect(demoPorts(files, 4040)).toEqual([
      { name: "showcase", port: 4040 },
      { name: "contractor-declines", port: 4041 },
      { name: "gas-leak", port: 4042 },
      { name: "happy-path-full", port: 4043 },
    ]);
  });

  it("gives the same ports whatever order the folder lists the files in", () => {
    const files = ["b.db", "showcase.db", "a.db"];
    expect(demoPorts(files, 5000)).toEqual(demoPorts([...files].reverse(), 5000));
  });

  it("starts alphabetically from the base port when there is no showcase", () => {
    expect(demoPorts(["b.db", "a.db"], 4040)).toEqual([
      { name: "a", port: 4040 },
      { name: "b", port: 4041 },
    ]);
  });

  it("ignores files that are not databases, such as the wal and shm side files", () => {
    const files = ["showcase.db", "showcase.db-shm", "showcase.db-wal", "notes.txt"];
    expect(demoPorts(files, 4040)).toEqual([{ name: "showcase", port: 4040 }]);
  });
});
