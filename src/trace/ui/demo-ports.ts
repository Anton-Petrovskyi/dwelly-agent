// Gives every demo database a fixed port, so the URLs written down before the interview stay
// valid: `showcase` takes the base port, the rest follow in alphabetical order.

const FIRST_DEMO = "showcase";

export type DemoPort = { name: string; port: number };

export function demoPorts(fileNames: string[], basePort: number): DemoPort[] {
  const names = fileNames
    .filter((file) => file.endsWith(".db"))
    .map((file) => file.slice(0, -".db".length));
  const rest = names.filter((name) => name !== FIRST_DEMO).sort();
  const ordered = names.includes(FIRST_DEMO) ? [FIRST_DEMO, ...rest] : rest;
  return ordered.map((name, index) => ({ name, port: basePort + index }));
}
