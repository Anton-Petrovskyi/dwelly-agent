// One place that decides how logs look: readable colours for a human at a terminal,
// structured JSON everywhere else (pipes, files, CI, tests).
// Callers attach context with `logger.child({ eventId, caseId })`.

import pino, { type Logger } from "pino";
import type { LogLevel } from "./config/env";

export function createLogger(level: LogLevel): Logger {
  if (!shouldPrettyPrint()) {
    return pino({ level });
  }
  return pino({ level, transport: { target: "pino-pretty", options: { colorize: true } } });
}

function shouldPrettyPrint(): boolean {
  const isTerminal = process.stdout.isTTY === true;
  const isUnderVitest = process.env.VITEST !== undefined;
  return isTerminal && !isUnderVitest;
}
