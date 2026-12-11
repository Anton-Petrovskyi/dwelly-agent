// When a landlord pushes back on a price, the contractor sets out options and we send the
// landlord a summary with one recommendation (archive case 07). The recommendation is a rule,
// not the model's opinion: the cheapest option that fixes the problem for good; failing that,
// the original quote. With no options at all it says so, and claims nothing about them. The
// model only extracted the options. Pure: no IO.

import { formatGbp } from "../lib/money";
import type { QuoteOption } from "../llm/understanding";

export type Recommendation = { lines: string[]; recommendation: string };

/** One line per option, then the recommendation and why. */
export function summariseOptions(
  options: readonly QuoteOption[],
  quoteGbp: number | null,
): Recommendation {
  const original =
    quoteGbp === null ? "the original quote" : `the original quote of ${formatGbp(quoteGbp)}`;
  if (options.length === 0) {
    return { lines: [], recommendation: `The contractor offered no alternatives to ${original}.` };
  }
  const lines = options.map(describeOption);
  const lasting = options.filter((option) => option.fixes_for_good);
  const best = cheapest(lasting);
  if (best !== undefined) {
    const why = "it is the cheapest option that fixes the problem for good";
    return { lines, recommendation: `We recommend ${label(best)}, because ${why}.` };
  }
  const why = "none of the alternatives fixes the problem for good";
  return { lines, recommendation: `We recommend ${original}, because ${why}.` };
}

function describeOption(option: QuoteOption): string {
  return `${label(option)}. Pros: ${option.pros}. Cons: ${option.cons}.`;
}

function label(option: QuoteOption): string {
  return option.cost_gbp === undefined
    ? option.summary
    : `${option.summary} (${formatGbp(option.cost_gbp)})`;
}

/** The lowest priced option; one with no price counts as dearest. */
function cheapest(options: readonly QuoteOption[]): QuoteOption | undefined {
  const priced = [...options].sort(
    (a, b) => (a.cost_gbp ?? Number.POSITIVE_INFINITY) - (b.cost_gbp ?? Number.POSITIVE_INFINITY),
  );
  return priced[0];
}
