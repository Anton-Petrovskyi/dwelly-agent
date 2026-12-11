# Progress

Live status of the build, updated by the coordinator each time a stage finishes. Details and verification are in [`docs/build-log.md`](docs/build-log.md); briefs are in [`docs/briefs/`](docs/briefs/).

_Last update: 21:12 (local time, 10 Dec 2026)._

## Phases

| # | Phase | Status | Started | Finished / ETA | Verified by coordinator |
|---|---|---|---|---|---|
| 1 | Plumbing: event store, outbox, traces, fake world, Claude harness | ✅ done | 17:20 | 18:57 | `check` 166 tests, 2 scenarios, 2 reviews + fixes |
| 2 | LLM understanding + triage evals (archive + blind holdout) | ✅ done | 18:58 | 19:17 | `check` 203 tests; archive 14/15, holdout 18/20 |
| 3 | Decisions, cases, first replies (gas / out-of-scope / self-fix / clarify / re-triage) | ✅ done | 19:18 | 19:50 | `check` 266 tests, 10 scenarios; evals 15/15, 19/20 |
| 4 | Contractors, work orders, decline, chase-then-switch, timers | ✅ done | 19:52 | 20:24 | `check` 324 tests, 17 scenarios; archive eval 15/15, trade 11/11 |
| 6a | Trace web page (`bun run ui`) | ✅ done (pulled forward) | 19:52 | 19:55 | own tests; combined check after Phase 4 |
| 5 | Money and time: quote → landlord approval / cap / push-back → slot → done → close | ✅ done | 20:28 | 20:55 | `check` 372 tests, 24 scenarios; real runs pass |
| R+6 | Review of Phases 2–5 ∥ red-team pass (real Gemini) | ✅ done | 20:58 | 21:10 | review: 2 blockers, 7 majors, 5 minors; red-team: 14 behaviours, 7 fix-now |
| 6-F1 | Fix round 1: runtime, routing, waiting (incl. both blockers) | ✅ done | 21:13 | 21:47 | 395 tests, 25/25 scenarios offline |
| 6-F2 | Fix round 2: policy correctness (red-team findings) | ✅ done | 21:50 | 22:30 | 447 tests, 33/33 scenarios offline |
| 7 | Story: README (mermaid, trade-offs, weaknesses), demo script, ADRs | ✅ done | 22:32 | 22:36 | README, demo script, 6 ADRs |
| 8-1 | Inbound protection: screen, throttle, fragment merge, LLM breaker | ✅ done | 22:55 | 23:30 | 549 tests, 38/38 scenarios |
| 8-2 | Live readiness: trace --surprises, dry-run db, unknown create_case, needs-human panel | ✅ done | 22:55 | 23:10 | verified with 8-1 |
| 8-3 | Outbound safety: off-topic/misdirected, templates, draft guard, fact allow-list, memory | ✅ done | 23:35 | 00:20 | 604 tests, 42/42 scenarios |
| 8-5 | Cost: ack filter, no thinking, model cascade, cost in traces | ✅ done | 00:22 | 01:00 | 664 tests, 42/42 scenarios |
| 8-4 | Blind holdout-v2 + 1 cascade eval run | ✅ done | – | 01:05 | archive 15/15 urgency; holdout-v2 22/24 urgency, 0 missed hazards; $0.20 |
| 9 | Final docs refresh + cascade on by default | ✅ done | 01:08 | 01:20 | 665 tests, 42/42 scenarios, 3 new ADRs |

ETAs assume ~30 min per implementation stage, as Phases 2–3 took. A failing red-team pass or a large fix round adds ~20–30 min.

## Usage of the 5-hour window (estimates)

Claude Code shows me no usage meter. The numbers are estimated from subagent token reports, calibrated on your "~27% after Phase 1" reading. **Tell me the real % any time, and I'll recalibrate.**

| Stage | Est. share of the 5h window | Cumulative |
|---|---|---|
| Phase 1 (incl. one-off research, refactor, 2 reviews) | ~31% | ~31% |
| Phase 2 | ~5% | ~36% |
| Phase 3 | ~4% | ~40% |
| Trace web page (Sonnet) | ~1% | ~41% |
| Phase 4 | ~5% | ~46% |
| Phase 5 | ~4% | ~50% |
| Review ∥ red-team | ~3% | ~53% |
| **Used so far** | | **≈ 53%** |
| Fix rounds 1 + 2 (21 items, more than planned) | ~8% | ~61% |
| Phase 7 (Sonnet, docs) | ~1% | ~62% |
| Coordination overhead for the rest | ~2% | **≈ 64% projected total** |

The 5-hour window is rolling. It started around 17:15, so it should reset around 22:15, before Phases 6–7 finish. That leaves extra headroom.

## Real-money spend (Gemini)
| Item | Runs | Est. cost |
|---|---|---|
| Triage evals (6 result files, measured) | ≤ 1.0M in / ≤ 0.23M out tokens | ~$0.8–1.6 |
| Real-LLM scenario runs (26 runs, 386 calls, measured from traces) | 1.47M in / 0.51M out tokens | ~$3.0 |
| **Total (measured, user saw −$5)** | | **≈ $4–4.6** |
| After the cost decision | 1 user-approved run (correction check) | ~$0.11 |
| Cascade eval (archive + holdout-v2, measured by the runner) | 58 calls | $0.20 |

## Waiting on you
Nothing. Optional: `claude update` (red-team fresh context), keep the lid open and the charger in.
