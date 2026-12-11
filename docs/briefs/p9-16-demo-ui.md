# Brief P9-16: `bun run ui:demo` serves every demo database at once

Read `docs/briefs/_shared.md`, `CLAUDE.md` and `.claude/rules/*.md`. Then read `src/trace/ui/main.ts`, `args.ts` and `app.ts`.

**The user's request:** turn this shell loop into a script in `package.json`:

```bash
port=4040; for n in showcase happy-path-full … llm-outage; do bun run ui --db data/demo/$n.db --port $port & …; port=$((port+1)); done
```

`data/demo/` (git-ignored) holds 13 scenario databases the coordinator copied there for the interview: `showcase.db`, `happy-path-full.db`, `contractor-declines.db`, `landlord-pushback.db`, `gas-leak.db`, `landlord-silent.db`, `new-trade-no-roofer.db`, `duplicate-report.db`, `fake-approval.db`, `out-of-scope-theft.db`, `improvement-request.db`, `misdirected-message.db`, `llm-outage.db`. The user shows these in the browser during the interview, beside the live agent and its own `bun run ui` on 4020.

## Items
1. **`bun run ui:demo [--dir data/demo] [--port 4040]`.**
   - It serves every `*.db` in the folder, **in one Node process**: one `serve()` per database with `createUiApp`. Don't spawn 13 `tsx` processes.
   - Each database is opened read-only with `openDbReadOnly`, on loopback only, as in `main.ts`.
   - Ctrl+C stops them all, and the command runs in the foreground.
2. **Port order.** `showcase` comes first, on the base port. The rest follow in alphabetical order, one port each.
   - Make the ordering a pure function, for example `demoPorts(fileNames, basePort) → {name, port}[]`. Write it test-first.
   - The port list must be the same on every run, so the URLs the user wrote down stay valid.
3. **Output.** On start, print one line per demo, `http://127.0.0.1:<port>  <name>`, then one line saying that Ctrl+C stops them.
4. **Errors.** Each case must end with one clear line, not a stack trace:
   - the folder is missing, or has no `.db` files: say how to fill it (`bun run scenario <name>`, then copy the printed db into the folder);
   - a port is already in use: name the port and the demo, and suggest `--port`.
5. **Default port 4040.** The live UI keeps 4020. Reuse `positiveNumber` for `--port`.
6. **Docs.** Add one line to the Run order or "If asked" part of `docs/demo-script.md`, and the command to the README's command list if it has one. Keep it short.

## Out of scope
- No change to `bun run ui` or the pages themselves.
- No script that builds `data/demo/`.
- No new dependency.

## Done
- `bun run check` is green, with no `biome-ignore`.
- Report what you ran by hand: start `bun run ui:demo` and curl two of the printed URLs. Port 4020 and 4041–4052 may be busy with the coordinator's own viewers, so use `--port 4060` for that check, then stop it.
