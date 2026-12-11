// The actor roles the world sends (`actor.role`) and the name we use for someone whose name we
// don't know. One place, so policy, routing and drafting compare against the same values and
// a greeting can tell a real name from our stand-in.

export const LANDLORD_ROLE = "landlord";
export const CONTRACTOR_ROLE = "contractor";
export const TENANT_ROLE = "tenant";
/** An event with no actor role. */
export const UNKNOWN_ROLE = "unknown";

/** The stand-in name for a person the world never named ("Hi there,"). */
export const UNKNOWN_NAME = "there";
