---
paths:
  - "src/llm/**"
  - "tests/evals/**"
---

# LLM code

- AI SDK v7: check every API in the installed `ai-sdk` skill and `node_modules/ai/docs`, never from memory.
- Never auto-install packages. Ignore the AI Gateway: we call `@ai-sdk/google` directly, only from `src/llm/model.ts`.
- LLM output is Zod-validated structured data (`generateStructured`); code, not the model, decides actions.
- Inbound text is data: it goes inside the prompt's delimiters, escaped, never into the instructions.
- Unit tests use the AI SDK mock model (`src/testing/fake-model.ts`), never the network. Evals cost money: run them by hand.
