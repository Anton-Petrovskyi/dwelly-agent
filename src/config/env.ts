// Every setting the agent reads from the environment, validated once at startup.
// A bad or missing value stops the process immediately with a list of every problem,
// instead of surfacing later as a confusing failure deep inside a poll or an API call.

import { z } from "zod";

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
const LLM_PROVIDERS = ["google"] as const;

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash";

/** Turns zod's "expected string, received undefined" into a plain "is required". */
const required = {
  error: (issue: { input: unknown }) => (issue.input === undefined ? "is required" : undefined),
};

const envSchema = z
  .object({
    WORLD_URL: z.url(required),
    WORLD_TOKEN: z.string(required).min(1, "must not be empty"),
    DATA_DIR: z.string().min(1).default("data"),
    DRY_RUN: z.stringbool().default(false),
    POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
    // Our own limiter budget for world-changing calls; the world's real limit is unknown.
    MUTATIONS_PER_MINUTE: z.coerce.number().int().positive().default(20),
    LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
    LLM_PROVIDER: z.enum(LLM_PROVIDERS).default("google"),
    GEMINI_API_KEY: z.string().min(1).optional(),
    GEMINI_MODEL: z.string().min(1).default(DEFAULT_GEMINI_MODEL),
  })
  .transform((env) => ({
    worldUrl: env.WORLD_URL,
    worldToken: env.WORLD_TOKEN,
    dataDir: env.DATA_DIR,
    dryRun: env.DRY_RUN,
    pollIntervalMs: env.POLL_INTERVAL_MS,
    mutationsPerMinute: env.MUTATIONS_PER_MINUTE,
    logLevel: env.LOG_LEVEL,
    llm: {
      provider: env.LLM_PROVIDER,
      geminiApiKey: env.GEMINI_API_KEY,
      geminiModel: env.GEMINI_MODEL,
    },
  }));

export type Config = z.output<typeof envSchema>;
export type LogLevel = Config["logLevel"];

export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${describeIssues(result.error)}`);
  }
  return result.data;
}

function describeIssues(error: z.ZodError): string {
  const lines = error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
  return lines.join("\n");
}
