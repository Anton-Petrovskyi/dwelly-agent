import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createApiDocsApp } from "./app";
import { listen, type RunningServer } from "./server";

type Seen = { method: string; url: string; headers: Headers; body: string };

const running: RunningServer[] = [];

afterEach(async () => {
  for (const { server } of running.splice(0)) {
    await new Promise((done) => server.close(done));
  }
});

/** A fake world: records each request it gets and answers 201 with a JSON body. */
async function startFakeTarget(seen: Seen[]): Promise<string> {
  const { Hono } = await import("hono");
  const target = new Hono();
  target.all("*", async (c) => {
    const { method, url, raw } = c.req;
    seen.push({ method, url, headers: raw.headers, body: await raw.text() });
    return c.json({ ok: true }, 201);
  });
  const started = await listen(target, 0);
  running.push(started);
  return `http://127.0.0.1:${started.port}`;
}

async function startDocs(target: string, token?: string): Promise<string> {
  const spec = { openapi: "3.1.0", servers: [{ url: "https://real.example" }], paths: {} };
  const started = await listen(createApiDocsApp({ spec, target, token }), 0);
  running.push(started);
  return `http://127.0.0.1:${started.port}`;
}

describe("api docs", () => {
  it("serves the spec with servers rewritten to the proxy", async () => {
    const docs = await startDocs("http://localhost:1");
    const spec = (await (await fetch(`${docs}/openapi.json`)).json()) as { servers: unknown };
    expect(spec.servers).toEqual([{ url: "/world", description: "proxied to http://localhost:1" }]);
  });

  it("serves Swagger UI at / and Redoc at /redoc", async () => {
    const docs = await startDocs("http://localhost:1");
    expect(await (await fetch(`${docs}/`)).text()).toContain("SwaggerUIBundle");
    expect(await (await fetch(`${docs}/redoc`)).text()).toContain("<redoc");
  });

  it("proxies a GET with its path and query", async () => {
    const seen: Seen[] = [];
    const docs = await startDocs(await startFakeTarget(seen));
    const response = await fetch(`${docs}/world/events?cursor=7`);
    expect(response.status).toBe(201);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ ok: true });
    expect(new URL(seen[0]?.url ?? "").pathname + new URL(seen[0]?.url ?? "").search).toBe(
      "/events?cursor=7",
    );
  });

  it("proxies a POST with its body and the forwarded headers", async () => {
    const seen: Seen[] = [];
    const docs = await startDocs(await startFakeTarget(seen));
    await fetch(`${docs}/world/cases`, {
      method: "POST",
      body: '{"a":1}',
      headers: {
        "content-type": "application/json",
        "idempotency-key": "k1",
        authorization: "Bearer mine",
      },
    });
    expect(seen[0]?.method).toBe("POST");
    expect(seen[0]?.body).toBe('{"a":1}');
    expect(seen[0]?.headers.get("idempotency-key")).toBe("k1");
    expect(seen[0]?.headers.get("content-type")).toBe("application/json");
  });

  it("adds the token only when the request has no Authorization header", async () => {
    const seen: Seen[] = [];
    const docs = await startDocs(await startFakeTarget(seen), "env-token");
    await fetch(`${docs}/world/events`);
    await fetch(`${docs}/world/events`, { headers: { authorization: "Bearer typed" } });
    expect(seen[0]?.headers.get("authorization")).toBe("Bearer env-token");
    expect(seen[1]?.headers.get("authorization")).toBe("Bearer typed");
  });

  it("never sends the token to the page", async () => {
    const docs = await startDocs("http://localhost:1", "env-token");
    const pages = await Promise.all(["/", "/redoc", "/openapi.json"].map((p) => fetch(docs + p)));
    for (const page of pages) expect(await page.text()).not.toContain("env-token");
  });

  it("answers 502 when the target is down", async () => {
    const docs = await startDocs("http://127.0.0.1:1");
    const response = await fetch(`${docs}/world/events`);
    expect(response.status).toBe(502);
    expect(await response.text()).toContain("proxy could not reach");
  });

  it("listens on 127.0.0.1 only", async () => {
    const docs = await startDocs("http://localhost:1");
    const { server } = running[running.length - 1] as RunningServer;
    expect((server.address() as AddressInfo).address).toBe("127.0.0.1");
    expect(docs).toContain("127.0.0.1");
  });
});
