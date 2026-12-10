// Time helpers shared by every module. Every timestamp we store is an ISO-8601 UTC string built
// from an injected epoch-ms clock, so ordering by text is ordering by time; this is the one
// place that format is chosen.

export const MS_PER_SECOND = 1000;

export function isoAt(epochMs: number): string {
  return new Date(epochMs).toISOString();
}
