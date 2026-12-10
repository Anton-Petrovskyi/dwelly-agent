// Command-line flags arrive as strings; this turns one into a positive number or stops the
// script with a message that names the flag, instead of running with NaN.

export function positiveNumber(flag: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${flag} must be a positive number, got "${raw}"`);
  }
  return value;
}
