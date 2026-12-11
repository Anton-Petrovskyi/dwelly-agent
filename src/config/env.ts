// Every setting the agent reads from the environment, validated once at startup.
// A bad or missing value stops the process immediately with a list of every problem,
// instead of surfacing later as a confusing failure deep inside a poll or an API call.
// The LLM settings also load on their own, for scripts that never talk to the world.

import { z } from "zod";

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
const LLM_PROVIDERS = ["google"] as const;
/** The AI SDK's portable reasoning levels; Google maps each to its own thinking setting. */
const REASONING_LEVELS = ["provider-default", "none", "minimal", "low", "medium", "high"] as const;

/** The strong tier: what every call used before the cascade. */
const DEFAULT_STRONG_MODEL = "gemini-3.5-flash";
const DEFAULT_CHEAP_MODEL = "gemini-3.5-flash-lite";

/** Turns zod's "expected string, received undefined" into a plain "is required". */
const required = {
  error: (issue: { input: unknown }) => (issue.input === undefined ? "is required" : undefined),
};

const llmEnvShape = {
  LLM_PROVIDER: z.enum(LLM_PROVIDERS).default("google"),
  GEMINI_API_KEY: z.string().min(1).optional(),
  // The one-model setting from before the cascade: still read, as the strong tier's default.
  GEMINI_MODEL: z.string().min(1).optional(),
  GEMINI_MODEL_UNDERSTAND: z.string().min(1).default(DEFAULT_CHEAP_MODEL),
  GEMINI_MODEL_ESCALATE: z.string().min(1).optional(),
  GEMINI_MODEL_DRAFT: z.string().min(1).optional(),
  LLM_CASCADE: z.stringbool().default(true),
  LLM_UNDERSTAND_REASONING: z.enum(REASONING_LEVELS).default("minimal"),
};

type LlmEnv = z.output<z.ZodObject<typeof llmEnvShape>>;

export type Reasoning = (typeof REASONING_LEVELS)[number];

function toLlmConfig(env: LlmEnv) {
  return {
    provider: env.LLM_PROVIDER,
    geminiApiKey: env.GEMINI_API_KEY,
    cascade: env.LLM_CASCADE,
    models: modelsOf(env),
    understandReasoning: env.LLM_UNDERSTAND_REASONING,
  };
}

/**
 * The model of each task. Drafting left unset follows the cascade switch: the cheap model with
 * the cascade on, else the strong one, so LLM_CASCADE=false keeps every call as it was.
 */
function modelsOf(env: LlmEnv) {
  const escalate = env.GEMINI_MODEL_ESCALATE ?? env.GEMINI_MODEL ?? DEFAULT_STRONG_MODEL;
  const draftDefault = env.LLM_CASCADE ? DEFAULT_CHEAP_MODEL : escalate;
  return {
    understand: env.GEMINI_MODEL_UNDERSTAND,
    escalate,
    draft: env.GEMINI_MODEL_DRAFT ?? draftDefault,
  };
}

const llmEnvSchema = z.object(llmEnvShape).transform(toLlmConfig);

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
    ...llmEnvShape,
  })
  .transform((env) => ({
    worldUrl: env.WORLD_URL,
    worldToken: env.WORLD_TOKEN,
    dataDir: env.DATA_DIR,
    dryRun: env.DRY_RUN,
    pollIntervalMs: env.POLL_INTERVAL_MS,
    mutationsPerMinute: env.MUTATIONS_PER_MINUTE,
    logLevel: env.LOG_LEVEL,
    llm: toLlmConfig(env),
  }));

export type Config = z.output<typeof envSchema>;
export type LlmConfig = Config["llm"];
export type LogLevel = Config["logLevel"];

type Env = Record<string, string | undefined>;

export function loadConfig(source: Env = process.env): Config {
  return parseOrThrow(envSchema, source);
}

/** Only the LLM settings, for `llm:check` and the evals. */
export function loadLlmConfig(source: Env = process.env): LlmConfig {
  return parseOrThrow(llmEnvSchema, source);
}

function parseOrThrow<Schema extends z.ZodType>(schema: Schema, source: Env): z.output<Schema> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${describeIssues(result.error)}`);
  }
  return result.data;
}

function describeIssues(error: z.ZodError): string {
  const lines = error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
  return lines.join("\n");
}
