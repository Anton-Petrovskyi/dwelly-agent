// Thrown values are `unknown` in TypeScript; this turns any of them into one line for a
// trace or a log, so callers never have to guess whether they caught an Error.

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
}
