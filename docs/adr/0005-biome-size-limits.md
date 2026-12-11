# 0005. Biome-enforced size limits instead of ESLint

Status: accepted.

## Context
Every function must be readable live in an interview, and the code is largely written by coding agents, which tend to grow long functions. Rules written in prose get ignored; rules the build enforces do not. We first planned ESLint for this.

## Decision
Use Biome, which was already installed for formatting and linting (`biome.json`): at most 30 lines per function, 200 lines per file (350 for tests), cognitive complexity 10, 4 parameters (`noExcessiveLinesPerFunction`, `noExcessiveLinesPerFile`, `noExcessiveCognitiveComplexity`, `useMaxParams`). Suppressions are not allowed: code is refactored to fit. `bun run check` runs the lint. The `clean-code` skill describes how to refactor.

## Alternatives
- ESLint with the same rules: a second linter and more dependencies; Biome 2.6 has these rules in its stable groups, so none was added.
- Limits as advice in CLAUDE.md only: no enforcement.

## Consequences
- Many small files, each with a header saying why it exists.
- Size is a rough proxy for readability, so some splits are for the linter's sake. We accept that.
- Markdown and `docs/` are excluded from Biome's formatting, because it rewrote them once.
