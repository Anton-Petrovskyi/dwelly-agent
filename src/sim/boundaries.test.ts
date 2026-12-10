import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SIM_DIR = new URL("./", import.meta.url);
const PACKAGE_JSON = new URL("../../package.json", import.meta.url);
// Agent code, the agent's database, and the scenario runner that wires the agent in.
const FORBIDDEN_FOLDERS = ["agent", "core", "llm", "db", "scenario"];
// `from "../x"`, `import "../x"` and `import("../x")`.
const SRC_IMPORT = /(?:from|import)\s*\(?\s*"\.\.\/([^/"]+)/g;

/** Each src/sim file with the src folders it imports from (`../<folder>/...`). */
function simImports(): { file: string; folders: string[] }[] {
  const files = readdirSync(SIM_DIR).filter((name) => name.endsWith(".ts"));
  return files.map((file) => {
    const text = readFileSync(new URL(file, SIM_DIR), "utf8");
    const folders = [...text.matchAll(SRC_IMPORT)].map((match) => match[1] ?? "");
    return { file, folders };
  });
}

describe("the sim's boundaries", () => {
  it("never imports agent code or the agent's db: it is the agent's opponent, not its twin", () => {
    const offenders = simImports().filter(({ folders }) =>
      folders.some((folder) => FORBIDDEN_FOLDERS.includes(folder)),
    );

    expect(offenders).toEqual([]);
  });

  it("runs `bun run scenario` from a file that exists outside src/sim", () => {
    const scripts: Record<string, string> = JSON.parse(readFileSync(PACKAGE_JSON, "utf8")).scripts;
    const entry = scripts.scenario?.split(" ").find((part) => part.endsWith(".ts")) ?? "";

    expect(entry).not.toMatch(/^src\/sim\//);
    expect(existsSync(new URL(`../../${entry}`, import.meta.url))).toBe(true);
  });
});
