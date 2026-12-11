// Who wrote what, at a glance: each person on a case gets a background tint, in the order they
// first appear, so a page always looks the same. Past the palette the tints repeat with another
// border pattern, so two people never look alike. Our own messages use a neutral tint outside
// the palette. The classes are defined in style.ts; colour is never the only signal.

/** How many tints style.ts defines (`person-0` … `person-7`). */
export const PALETTE_SIZE = 8;
/** Border patterns for each pass through the palette: solid, dashed, dotted, double. */
const PATTERN_COUNT = 4;

/** Our own messages' class: a neutral tint that no person gets. */
export const OUR_CLASS = "person-us";
const UNCOLOURED = "none";

export type PersonColour = { tint: number; pattern: number };

export function personColours(actorIdsInOrder: readonly string[]): Map<string, PersonColour> {
  const colours = new Map<string, PersonColour>();
  for (const actorId of actorIdsInOrder) {
    if (!colours.has(actorId)) {
      colours.set(actorId, colourAt(colours.size));
    }
  }
  return colours;
}

function colourAt(position: number): PersonColour {
  const pass = Math.floor(position / PALETTE_SIZE);
  return { tint: position % PALETTE_SIZE, pattern: pass % PATTERN_COUNT };
}

/** The classes of a person's own message: "person-3", or "person-3 pattern-1" past the palette. */
export function personClass(colour: PersonColour | undefined): string {
  return colourClasses("", colour);
}

/** The classes that put a recipient's colour on the edge of our message to them. */
export function recipientClass(colour: PersonColour | undefined): string {
  return colourClasses("to-", colour);
}

function colourClasses(prefix: string, colour: PersonColour | undefined): string {
  if (colour === undefined) {
    return `${prefix}person-${UNCOLOURED}`;
  }
  const tint = `${prefix}person-${colour.tint}`;
  return colour.pattern === 0 ? tint : `${tint} ${prefix}pattern-${colour.pattern}`;
}
