// The actor roles the world sends (`actor.role`) and the name we use for someone whose name we
// don't know. One place, so policy, routing and drafting compare against the same values and
// a greeting can tell a real name from our stand-in. The live world also uses other labels for
// some roles ("provider" for a contractor); canonicalRole reads them as ours.

export const LANDLORD_ROLE = "landlord";
export const CONTRACTOR_ROLE = "contractor";
export const TENANT_ROLE = "tenant";
/** An event with no actor role. */
export const UNKNOWN_ROLE = "unknown";

/** Other labels the world uses for a role of ours. "unknown" is never an alias: never trusted. */
const ROLE_ALIASES: ReadonlyMap<string, string> = new Map([["provider", CONTRACTOR_ROLE]]);

/** The role policy compares against: an alias read as its role, anything else as given. */
export function canonicalRole(role: string): string {
  return ROLE_ALIASES.get(role) ?? role;
}

/** The stand-in name for a person the world never named ("Hi there,"). */
export const UNKNOWN_NAME = "there";
