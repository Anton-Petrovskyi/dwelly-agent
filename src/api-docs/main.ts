// `bun run api:docs [--port 8088] [--target <url>]`: Swagger UI and Redoc for the world API, with
// a proxy so "Try it out" works from the browser. The target defaults to WORLD_URL, else the local sim.

import { readFile } from "node:fs/promises";
import { z } from "zod";
import { createApiDocsApp } from "./app";
import { readOptions } from "./options";
import { LISTEN_HOST, listen } from "./server";

const SPEC_PATH = "docs/api/openapi.json";

async function main(): Promise<void> {
  const options = readOptions(process.argv.slice(2), process.env);
  const raw: unknown = JSON.parse(await readFile(SPEC_PATH, "utf8"));
  const spec = z.record(z.string(), z.unknown()).parse(raw);
  const app = createApiDocsApp({ spec, target: options.target, token: options.token });

  const { port } = await listen(app, options.port);
  console.log(`API docs:  http://${LISTEN_HOST}:${port}/  (Redoc: /redoc)`);
  console.log(`Proxy to:  ${options.target}`);
  console.log(
    `Token:     ${options.token ? "injected from WORLD_TOKEN" : "not set (use Authorize in the page)"}`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
