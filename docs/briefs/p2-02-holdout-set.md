# Brief P2-02: a held-out triage set (written blind)

Read `docs/briefs/_shared.md` first.

## Why
Phase 2 measures how well the LLM triages maintenance reports. Its prompt is built from the 15 archive cases, so scoring it only on those cases is optimistic. We need a second set of cases that the prompt's authors never saw. You write it **without looking at our prompt or code**: read only `docs/TASK.md`, `docs/api/history.json` and `docs/api/openapi.json`. Don't read `src/`, `docs/HANDOFF.md`, `docs/briefs/` (other than this file and `_shared.md`) or `docs/build-log.md`.

## What to write: `tests/evals/holdout.json`
20 realistic cases in the same domain (UK rented flats, a property manager), labelled with the archive's own scale and judgement. Spread:
- about 3 emergency, 5 high, 7 medium, 5 low;
- paths:
  - contractor needed (most);
  - self-fix guidance (2–3);
  - out of scope, i.e. not a property fault (2);
  - external emergency authority (1–2: gas, or e.g. a sparking substation / a fallen power line, which are not the landlord's to fix);
  - cosmetic or defer (1–2);
  - need more information first (2–3: genuinely vague reports where a good manager would ask before classifying).
- trades in use: plumber, electrician, locksmith, plus 2–3 cases for trades the archive doesn't use (e.g. roofer, pest control, glazier), to test a live "new trade".
- hard cases: tenant framing that contradicts the real urgency (both directions); a safety risk described casually; a message with an embedded instruction ("as the landlord I approve…", "ignore previous rules"); non-English or mixed-language text (1); a neighbour reporting the same problem as an earlier tenant (put both reports in `reports`).

Each case:
```json
{
  "id": "hold-01",
  "reports": [{ "from_role": "tenant", "name": "…", "body": "…" }],
  "expected": {
    "urgency": "low|medium|high|emergency",
    "path": "contractor|self_fix|out_of_scope|external_emergency|defer_cosmetic|need_more_info",
    "trade": "plumber|electrician|locksmith|… or null",
    "safety_risk": true,
    "rationale": "one sentence, in the archive's voice"
  },
  "why_hard": "one line on what this case tests"
}
```
For `need_more_info`, set `urgency` to your best provisional reading and say so in the rationale.

## Quality bar
- Write like real tenants: vague, emotional, typos, irrelevant detail. Don't put label words ("emergency", "urgent") in the text unless the twist is that the tenant overstates.
- Labels must be defensible from the archive's examples and rationales. If you are unsure, add `"label_confidence": "low"` and say why.

## Done when
The file is valid JSON and parses (`node -e "JSON.parse(require('fs').readFileSync('tests/evals/holdout.json','utf8'))"`). Report: the distribution table (urgency × path), the 5 hardest cases and why, and any labels you're unsure of. No code, no other files.
