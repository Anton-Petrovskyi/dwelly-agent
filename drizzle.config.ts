import { defineConfig } from "drizzle-kit";

// Used by `bun run db:generate` only: diffs src/db/schema.ts into a new committed migration.
// Applying migrations happens in code (openDb), so this file needs no database URL.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
});
