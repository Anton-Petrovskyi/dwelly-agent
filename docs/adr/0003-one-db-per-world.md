# 0003. One SQLite database per world

Status: accepted.

## Context
The task says the world can be reset, giving a fresh world and a new token. Our state (events, cases, outbox, timers, traces) is only valid for one world, and the cursor must match that world's feed.

## Decision
State lives in `DATA_DIR/world-<hash>.db`, where the hash is the first 12 hex characters of sha256 of `WORLD_URL|WORLD_TOKEN` (`src/db/world-db-path.ts`). A new token opens a new file with no cleanup, and the old file stays for inspection (`bun run trace --db <path>`). A `<db>.lock` file holds the agent's pid so only one agent runs per database; a lock left by a dead process is taken over. If the world reports a cursor lower than ours, the agent stops and says so.

## Alternatives
- One shared database with a world column on every table: a reset must be detected and cleaned up by hand, and a mistake mixes two worlds.
- A `DATABASE_URL` setting: the file would not follow the token automatically.

## Consequences
- A reset is just a new token.
- The local sim restarts from cursor 0 with the same URL and token, so after restarting it `bun run db:reset` is needed.
- The hash is a naming convenience, not a secret protection: the token itself is not stored in the file name.
