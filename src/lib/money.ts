// Prices as people read them: "£85", "£1,450". One formatter, so a quote reads the same in
// every message and recommendation.

export function formatGbp(amount: number): string {
  return `£${amount.toLocaleString("en-GB")}`;
}
