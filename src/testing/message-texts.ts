// Every message text we have on file, for the tests that prove a code filter leaves real
// messages alone: the archive's (docs/api/history.json) and every scenario's (timeline
// payloads, scripted replies, understanding fixtures).

import { readdirSync, readFileSync } from "node:fs";

const HISTORY = "docs/api/history.json";
const SCENARIOS_DIR = "scenarios";

export function archiveBodies(): string[] {
  return bodiesIn(JSON.parse(readFileSync(HISTORY, "utf8")));
}

export function scenarioBodies(): string[] {
  const files = readdirSync(SCENARIOS_DIR).filter((file) => file.endsWith(".json"));
  return files.flatMap((file) =>
    bodiesIn(JSON.parse(readFileSync(`${SCENARIOS_DIR}/${file}`, "utf8"))),
  );
}

/** Every `body` string anywhere in a JSON value. */
function bodiesIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(bodiesIn);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) =>
    key === "body" && typeof inner === "string" ? [inner] : bodiesIn(inner),
  );
}
