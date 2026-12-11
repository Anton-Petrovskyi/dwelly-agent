# Brief P9-06: `bun run api:docs`, the API docs with a working "Try it out"

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md`, then the prototype the coordinator wrote, which is outside the repo: `/private/tmp/claude-501/s/503041787760/scratchpad/api-docs/` (`serve.py`, `index.html`, `redoc.html`).

**Why:** the task server sends no CORS headers, so browser tools such as Swagger UI can't call it, and the user wants to explore the API in a UI before and during the interview. The prototype proved the approach: one local origin that serves Swagger UI and a proxy. Now make it a proper repo command in TypeScript.

## What to build
- **The command:** `bun run api:docs [--port 8088] [--target <url>]`, run via tsx on Node 22 like the other scripts. Put the code in a small module, for example `src/api-docs/`, and follow the repo's style and size rules.
- **It serves, on `127.0.0.1` only:**
  - `/`: Swagger UI. The page loads `swagger-ui-dist` from the unpkg CDN, so no npm dependency is needed. Set `persistAuthorization: true`.
  - `/redoc`: Redoc, from its CDN.
  - `/openapi.json`: `docs/api/openapi.json` with `servers` replaced by `[{ url: "/world", description: "proxied to <target>" }]`.
  - `/world/*`: a proxy to the target. It forwards the method, path, query, body and the `Content-Type` / `Accept` / `Authorization` / `Idempotency-Key` headers, and passes back the status, content type and body. A target it can't reach gives a 502 with a plain message.
- **Target:** `--target`, or else `WORLD_URL` from env (`.env` is loaded by the script runner the same way the other scripts load it). The local default is the sim on `http://localhost:4010`.
- **Token convenience:** if a request has no `Authorization` header and `WORLD_TOKEN` is set, the proxy adds `Bearer <WORLD_TOKEN>`. The token never goes to the browser page.
- **Startup output** prints the URL, the target, and whether a token is injected. It must never print the token itself.
- **Use only what is already installed:** Node's `http` and global `fetch`, or the existing `hono` / `@hono/node-server`. **Add no dependency.**
- **Tests** (vitest, on an ephemeral port, against a fake target server in the test):
  - the spec's `servers` is rewritten;
  - GET and POST are proxied with the body and headers;
  - the token is injected only when the request has none;
  - a target that is down gives 502;
  - it listens on 127.0.0.1.
- **Docs:**
  - one line in `README.md` under the commands;
  - one line in `docs/demo-script.md`: browse the API, and use GET only against the live world so you don't get in the agent's way;
  - no change to `CLAUDE.md` (this is a tool for people, not the coding agent).

**Constraints:**
- No real Gemini calls. Don't read `.env`. Run no git write commands. No `biome-ignore`.
- Port 8088 is in use by the prototype right now. Test on ephemeral ports. For a manual smoke test, use `--port 8099`, then stop the process.

## Report
- the files;
- how you smoke-tested it (the commands and the responses seen);
- `bun run check` output.
