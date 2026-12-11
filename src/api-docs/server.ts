// Starts the docs app on the loopback address only: the proxy can add the world token, so
// nothing else on the network may reach it.

import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import type { Hono } from "hono";

export const LISTEN_HOST = "127.0.0.1";

export type RunningServer = { server: Server; port: number };

export function listen(app: Hono, port: number): Promise<RunningServer> {
  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port, hostname: LISTEN_HOST }, (info) => {
      resolve({ server: server as Server, port: info.port });
    });
  });
}
