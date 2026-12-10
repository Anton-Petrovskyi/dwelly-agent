import { describe, expect, it } from "vitest";
import { loadConfig } from "./env";

const REQUIRED = { WORLD_URL: "http://localhost:4010", WORLD_TOKEN: "secret" };

describe("loadConfig", () => {
  it("applies the defaults when only the required variables are set", () => {
    const config = loadConfig(REQUIRED);

    expect(config).toEqual({
      worldUrl: "http://localhost:4010",
      worldToken: "secret",
      dataDir: "data",
      dryRun: false,
      pollIntervalMs: 1000,
      mutationsPerMinute: 20,
      logLevel: "info",
      llm: { provider: "google", geminiApiKey: undefined, geminiModel: "gemini-3.5-flash" },
    });
  });

  it("fails with a readable message naming WORLD_TOKEN when it is missing", () => {
    expect(() => loadConfig({ WORLD_URL: "http://localhost:4010" })).toThrow(
      "WORLD_TOKEN: is required",
    );
  });

  it("lists every problem at once, not just the first", () => {
    expect(() => loadConfig({ WORLD_URL: "not a url", POLL_INTERVAL_MS: "soon" })).toThrow(
      /WORLD_URL[\s\S]*WORLD_TOKEN[\s\S]*POLL_INTERVAL_MS/,
    );
  });

  it('parses DRY_RUN="false" as false, not as a truthy string', () => {
    expect(loadConfig({ ...REQUIRED, DRY_RUN: "false" }).dryRun).toBe(false);
    expect(loadConfig({ ...REQUIRED, DRY_RUN: "true" }).dryRun).toBe(true);
  });

  it("turns numeric strings into integers", () => {
    const config = loadConfig({ ...REQUIRED, POLL_INTERVAL_MS: "250", MUTATIONS_PER_MINUTE: "5" });

    expect(config.pollIntervalMs).toBe(250);
    expect(config.mutationsPerMinute).toBe(5);
  });
});
