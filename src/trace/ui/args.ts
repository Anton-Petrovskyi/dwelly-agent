// The UI's command line: `bun run ui [--db <path>] [--port 4020]`.

import { parseArgs } from "node:util";
import { positiveNumber } from "../../lib/positive-number";

const DEFAULT_PORT = "4020";

type UiArgs = { db?: string; port: number };

export function readUiArgs(args: string[]): UiArgs {
  const { values } = parseArgs({
    args,
    options: { db: { type: "string" }, port: { type: "string", default: DEFAULT_PORT } },
  });
  return { db: values.db, port: positiveNumber("--port", values.port) };
}
