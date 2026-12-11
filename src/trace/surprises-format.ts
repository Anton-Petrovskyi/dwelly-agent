// Prints the surprises as a short report for the terminal: one block per category with its
// total, then each group's count, key and example id, which `bun run trace <id>` explains.
// Reason codes of flagged cases get their plain words next to them.

import { plainWords } from "./attention-reasons";
import type { SurpriseCategory, SurpriseGroup } from "./surprises";

const COUNT_WIDTH = 5;

export function formatSurprises(categories: SurpriseCategory[]): string {
  const blocks = categories.map(formatCategory);
  const footer = "Explain any example with: bun run trace <id>";
  return [...blocks, footer].join("\n\n");
}

function formatCategory(category: SurpriseCategory): string {
  if (category.groups.length === 0) {
    return `${category.title}: none`;
  }
  const total = category.groups.reduce((sum, group) => sum + group.count, 0);
  const describe = category.id === "needs_attention" ? withPlainWords : (key: string) => key;
  const lines = category.groups.map((group) => groupLine(group, describe(group.key)));
  return [`${category.title}: ${total}`, ...lines].join("\n");
}

function groupLine(group: SurpriseGroup, text: string): string {
  const example = group.example === null ? "" : `  (e.g. ${group.example})`;
  return `${String(group.count).padStart(COUNT_WIDTH)}  ${text}${example}`;
}

function withPlainWords(code: string): string {
  return `${code}: ${plainWords(code)}`;
}
