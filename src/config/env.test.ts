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
      llm: {
        provider: "google",
        geminiApiKey: undefined,
        cascade: true,
        models: {
          understand: "gemini-3.5-flash-lite",
          escalate: "gemini-3.5-flash",
          draft: "gemini-3.5-flash-lite",
        },
        understandReasoning: "minimal",
      },
    });
  });

  it("with the cascade on, drafts on the cheap model unless GEMINI_MODEL_DRAFT names one", () => {
    const cascade = { ...REQUIRED, LLM_CASCADE: "true" };

    expect(loadConfig(cascade).llm.models.draft).toBe("gemini-3.5-flash-lite");
    expect(loadConfig({ ...cascade, GEMINI_MODEL_DRAFT: "x" }).llm.models.draft).toBe("x");
  });

  it("with the cascade off, every call uses the strong model", () => {
    const strong = loadConfig({ ...REQUIRED, LLM_CASCADE: "false" }).llm;

    expect(strong.cascade).toBe(false);
    expect(strong.models.draft).toBe("gemini-3.5-flash");
  });

  it("still reads the old GEMINI_MODEL, as the strong tier when GEMINI_MODEL_ESCALATE is unset", () => {
    const old = { ...REQUIRED, GEMINI_MODEL: "gemini-3.6-flash" };

    expect(loadConfig(old).llm.models.escalate).toBe("gemini-3.6-flash");
    expect(loadConfig({ ...old, GEMINI_MODEL_ESCALATE: "y" }).llm.models.escalate).toBe("y");
  });

  it("rejects a reasoning level the AI SDK doesn't know", () => {
    expect(() => loadConfig({ ...REQUIRED, LLM_UNDERSTAND_REASONING: "lots" })).toThrow(
      "LLM_UNDERSTAND_REASONING",
    );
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
