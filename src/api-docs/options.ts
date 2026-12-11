// Reads the command line and env for `api:docs`. Kept apart from main so the defaults are testable.

import { parseArgs } from "node:util";
import { positiveNumber } from "../lib/positive-number";

const DEFAULT_PORT = "8088";
const DEFAULT_TARGET = "http://localhost:4010";

export type DocsOptions = { port: number; target: string; token: string | undefined };

export function readOptions(argv: string[], env: NodeJS.ProcessEnv): DocsOptions {
  const { values } = parseArgs({
    args: argv,
    options: { port: { type: "string", default: DEFAULT_PORT }, target: { type: "string" } },
  });
  const target = values.target ?? env.WORLD_URL ?? DEFAULT_TARGET;
  return {
    port: positiveNumber("--port", values.port),
    target: new URL(target).href.replace(/\/+$/, ""),
    token: env.WORLD_TOKEN || undefined,
  };
}
