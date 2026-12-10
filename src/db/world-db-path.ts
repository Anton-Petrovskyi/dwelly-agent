// Each world (url + token) gets its own SQLite file, so a reset world with a new token
// starts from a clean database while the old file stays on disk for inspection.
// The token is hashed, never written into the file name.

import { createHash } from "node:crypto";
import { join } from "node:path";

const WORLD_KEY_LENGTH = 12;

type WorldDbPathInput = { dataDir: string; worldUrl: string; worldToken: string };

export function worldDbPath({ dataDir, worldUrl, worldToken }: WorldDbPathInput): string {
  return join(dataDir, `world-${worldKey(worldUrl, worldToken)}.db`);
}

export function worldKey(worldUrl: string, worldToken: string): string {
  const digest = createHash("sha256").update(`${worldUrl}|${worldToken}`).digest("hex");
  return digest.slice(0, WORLD_KEY_LENGTH);
}
