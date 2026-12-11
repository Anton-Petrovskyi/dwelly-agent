// The trace CLI's command line in one place:
// `bun run trace [eventId|caseId] [--surprises] [--json] [--db <path>]`.
// The scenario runner prints a trace command for its temporary db; building that command here,
// next to the parser, keeps what it prints and what the CLI accepts from drifting apart.

import { parseArgs } from "node:util";

const TRACE_SCRIPT = "bun run trace";
/** How many steps the CLI shows when no id is given. */
export const RECENT_COUNT = 50;

type TraceArgs = { id?: string; json: boolean; surprises: boolean; db?: string };

export function readTraceArgs(args: string[]): TraceArgs {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      surprises: { type: "boolean", default: false },
      db: { type: "string" },
    },
  });
  return { id: positionals[0], json: values.json, surprises: values.surprises, db: values.db };
}

/** The command that traces `id` (or a placeholder) in the database at `dbPath`. */
export function traceCommand(dbPath: string, id: string): string {
  return `${TRACE_SCRIPT} --db ${dbPath} ${id}`;
}
