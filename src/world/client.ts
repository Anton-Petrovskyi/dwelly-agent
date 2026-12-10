// The only way the agent talks to the world. Types come from the generated openapi.gen.ts,
// so a request or response that drifts from docs/api/openapi.json fails the typecheck.
// `fetch` is injectable so tests and the local sim can answer without a network.

import createClient from "openapi-fetch";
import type { components, paths } from "./openapi.gen";

export type ApiError = components["schemas"]["Error"];

/** How long any one world call (a poll or a mutation) may take before we give up on it. */
export const WORLD_CALL_TIMEOUT_MS = 15_000;

type WorldClientOptions = {
  baseUrl: string;
  token: string;
  fetch?: (request: Request) => Promise<Response>;
};

export function createWorldClient({ baseUrl, token, fetch }: WorldClientOptions) {
  return createClient<paths>({
    baseUrl,
    headers: { Authorization: `Bearer ${token}` },
    fetch,
  });
}

export type WorldClient = ReturnType<typeof createWorldClient>;
