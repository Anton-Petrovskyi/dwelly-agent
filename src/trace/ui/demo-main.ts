// `bun run ui:demo [--dir data/demo] [--port 4040]`: one process serves every demo database,
// each on its own port (see demoPorts). Read-only and loopback only, like `bun run ui`.

import { existsSync, readdirSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import { openDbReadOnly } from "../../db/client";
import { positiveNumber } from "../../lib/positive-number";
import { createUiApp } from "./app";
import { type DemoPort, demoPorts } from "./demo-ports";

const LOOPBACK = "127.0.0.1";
const DEFAULT_DIR = "data/demo";
const DEFAULT_PORT = "4040";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readDemoArgs(args: string[]): { dir: string; port: number } {
  const { values } = parseArgs({
    args,
    options: {
      dir: { type: "string", default: DEFAULT_DIR },
      port: { type: "string", default: DEFAULT_PORT },
    },
  });
  return {
    dir: values.dir ?? DEFAULT_DIR,
    port: positiveNumber("--port", values.port ?? DEFAULT_PORT),
  };
}

function findDemos(dir: string, basePort: number): DemoPort[] {
  const fill = `Fill it with: bun run scenario <name>, then copy the db it prints into ${dir}.`;
  if (!existsSync(dir)) {
    fail(`No demo folder at ${dir}. ${fill}`);
  }
  const demos = demoPorts(readdirSync(dir), basePort);
  if (demos.length === 0) {
    fail(`No .db files in ${dir}. ${fill}`);
  }
  return demos;
}

function startDemo(dir: string, demo: DemoPort, servers: Server[]): Promise<void> {
  const { db } = openDbReadOnly(join(dir, `${demo.name}.db`));
  const app = createUiApp({ db, worldKey: demo.name });
  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port: demo.port, hostname: LOOPBACK }, () =>
      resolve(),
    );
    servers.push(server as Server);
    server.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        fail(
          `Port ${demo.port} (demo "${demo.name}") is already in use. Try another start with --port.`,
        );
      }
      fail(`Demo "${demo.name}" on port ${demo.port}: ${error.message}`);
    });
  });
}

async function main(): Promise<void> {
  const { dir, port } = readDemoArgs(process.argv.slice(2));
  const demos = findDemos(dir, port);
  const servers: Server[] = [];
  for (const demo of demos) {
    await startDemo(dir, demo, servers);
  }
  for (const demo of demos) {
    console.log(`http://${LOOPBACK}:${demo.port}  ${demo.name}`);
  }
  console.log("Ctrl+C stops them all.");
}

main();
