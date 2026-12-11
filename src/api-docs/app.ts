// The web app behind `bun run api:docs`. The task server sends no CORS headers, so a browser
// page can't call it directly; this app serves the docs and a same-origin proxy to it instead.
// The token (if any) is added here, on the server side, and never reaches the page.

import { Hono } from "hono";
import { REDOC_PAGE, SWAGGER_PAGE } from "./pages";

export const PROXY_PREFIX = "/world";
const FORWARDED_HEADERS = ["content-type", "accept", "authorization", "idempotency-key"];
const BODYLESS_METHODS = ["GET", "HEAD"];

export type ApiDocsOptions = {
  /** The parsed OpenAPI document. Its `servers` is replaced. */
  spec: Record<string, unknown>;
  /** Base URL of the world, without a trailing slash. */
  target: string;
  /** Added as `Authorization: Bearer` when a request carries no Authorization header. */
  token?: string;
  fetch?: typeof fetch;
};

export function createApiDocsApp(options: ApiDocsOptions): Hono {
  const app = new Hono();
  const specForBrowser = withProxyServer(options.spec, options.target);

  app.get("/", (c) => c.html(SWAGGER_PAGE));
  app.get("/redoc", (c) => c.html(REDOC_PAGE));
  app.get("/openapi.json", (c) => c.json(specForBrowser));
  app.all(`${PROXY_PREFIX}/*`, (c) => forward(c.req.raw, options));
  return app;
}

function withProxyServer(spec: Record<string, unknown>, target: string) {
  const servers = [{ url: PROXY_PREFIX, description: `proxied to ${target}` }];
  return { ...spec, servers };
}

async function forward(request: Request, options: ApiDocsOptions): Promise<Response> {
  const incoming = new URL(request.url);
  const url = options.target + incoming.pathname.slice(PROXY_PREFIX.length) + incoming.search;
  const call = options.fetch ?? fetch;
  const init: RequestInit = {
    method: request.method,
    headers: forwardedHeaders(request, options.token),
  };
  if (!BODYLESS_METHODS.includes(request.method)) {
    init.body = await request.arrayBuffer();
  }
  try {
    return toResponse(await call(url, init));
  } catch (error) {
    return badGateway(url, error);
  }
}

function forwardedHeaders(request: Request, token: string | undefined): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (!headers.has("authorization") && token) {
    headers.set("authorization", `Bearer ${token}`);
  }
  return headers;
}

async function toResponse(upstream: Response): Promise<Response> {
  const headers = new Headers();
  const contentType = upstream.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  return new Response(await upstream.arrayBuffer(), { status: upstream.status, headers });
}

function badGateway(url: string, error: unknown): Response {
  const reason = error instanceof Error ? error.message : String(error);
  return new Response(`proxy could not reach ${url}: ${reason}`, {
    status: 502,
    headers: { "content-type": "text/plain" },
  });
}
