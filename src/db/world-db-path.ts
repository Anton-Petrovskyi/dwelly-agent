// Each world (url + token) gets its own SQLite file, so a reset world with a new token
// starts from a clean database while the old file stays on disk for inspection.
// A dry run gets a file of its own too (`-dry`): its rows are final and never sent, so the
// live run must not inherit them, and switching DRY_RUN off then needs no `db:reset`.
// The token is hashed, never written into the file name.

import { createHash } from "node:crypto";
import { join } from "node:path";

const WORLD_KEY_LENGTH = 12;
const DRY_RUN_SUFFIX = "-dry";

type WorldDbPathInput = {
  dataDir: string;
  worldUrl: string;
  worldToken: string;
  dryRun: boolean;
};

export function worldDbPath({ dataDir, worldUrl, worldToken, dryRun }: WorldDbPathInput): string {
  const suffix = dryRun ? DRY_RUN_SUFFIX : "";
  return join(dataDir, `world-${worldKey(worldUrl, worldToken)}${suffix}.db`);
}

export function worldKey(worldUrl: string, worldToken: string): string {
  const digest = createHash("sha256").update(`${worldUrl}|${worldToken}`).digest("hex");
  return digest.slice(0, WORLD_KEY_LENGTH);
}
