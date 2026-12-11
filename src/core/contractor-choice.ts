// Which contractor gets the job: the right trade, the capability the job needs (Gas Safe for a
// boiler or gas, a locksmith when the home can't be secured), then availability that fits the
// urgency, then rating. A contractor who did this work before, within its warranty (a problem
// that came back), is asked first if they still fit; then one the tenant asked for by name.
// Contractors who declined this case, or whom we let go for silence on it, are left out. Every
// contractor gets a reason, traced, so "why FlowFix?" is a lookup. Pure: no IO.

import type { Urgency } from "../llm/understanding";
import { type Availability, availabilityOf, FIT_MATCH, fitScore } from "./availability";
import type { Reason } from "./reasons";

export type Contractor = {
  id: string;
  name: string;
  trade: string;
  rating: number;
  availability: string;
};

/** What the job needs, as the understanding described it, and whom the tenant asked for. */
export type JobNeeds = {
  trade: string | null;
  needsGasSafe: boolean;
  security: boolean;
  requestedContractor?: string;
};

/** Why a contractor is out of the running on this case. */
export type Exclusion = { contractorId: string; why: "declined" | "silent" | "released" };

/** A contractor to ask first if they still fit, why, and the reason code that says so. */
export type Preference = {
  contractorId: string;
  why: string;
  reason: Extract<Reason, "WARRANTY_CONTRACTOR_FIRST" | "REQUESTED_CONTRACTOR_FIRST">;
};

export type ChoiceInput = {
  contractors: readonly Contractor[];
  job: JobNeeds;
  urgency: Urgency;
  excluded: readonly Exclusion[];
  /** Most important first: the first one still in the running is asked first. */
  preferred?: readonly Preference[];
};

type Considered = { contractorId: string; name: string; reason: string };
type Ranked = Considered & { availability: Availability };

/** `ranked` best first; `rejected` says why each other contractor was left out. */
export type Choice = { ranked: Ranked[]; rejected: Considered[] };

const LOCKSMITH = "locksmith";

const EXCLUSION_REASONS: Readonly<Record<Exclusion["why"], string>> = {
  declined: "declined this case",
  silent: "let go on this case after going silent",
  released: "let go on this case (job called off or a second quote wanted)",
};
const GAS_SAFE = /gas[\s-]?safe/i;

/** Other names for a trade; a gas engineer is a plumber who is Gas Safe registered. */
const SYNONYMS: Readonly<Record<string, { trade: string; gasSafe?: boolean }>> = {
  "gas engineer": { trade: "plumber", gasSafe: true },
  "gas safe engineer": { trade: "plumber", gasSafe: true },
  "heating engineer": { trade: "plumber" },
  plumbing: { trade: "plumber" },
  "plumbing and heating": { trade: "plumber" },
  electrical: { trade: "electrician" },
  locks: { trade: LOCKSMITH },
  roofing: { trade: "roofer" },
};

export function chooseContractors(input: ChoiceInput): Choice {
  const ranked: Ranked[] = [];
  const rejected: Considered[] = [];
  for (const contractor of input.contractors) {
    const why = rejectionOf(contractor, input);
    const named = { contractorId: contractor.id, name: contractor.name };
    if (why === undefined) {
      ranked.push({ ...named, availability: availabilityOf(contractor.availability), reason: "" });
    } else {
      rejected.push({ ...named, reason: why });
    }
  }
  return { ranked: rankFor(ranked, input), rejected };
}

/** The trade the job needs, normalised; a home that can't be secured needs a locksmith. */
function requiredTrade(job: JobNeeds): string | undefined {
  if (job.security) {
    return LOCKSMITH;
  }
  return job.trade === null ? undefined : normaliseTrade(job.trade).trade;
}

function rejectionOf(contractor: Contractor, input: ChoiceInput): string | undefined {
  const excluded = input.excluded.find((entry) => entry.contractorId === contractor.id);
  if (excluded !== undefined) {
    return EXCLUSION_REASONS[excluded.why];
  }
  return misfitFor(contractor, input.job);
}

/** Why the contractor can't do this job (trade, Gas Safe); undefined when they fit it. */
export function misfitFor(contractor: Contractor, job: JobNeeds): string | undefined {
  const trade = requiredTrade(job);
  if (trade === undefined) {
    return "the job names no trade";
  }
  const offered = normaliseTrade(contractor.trade);
  if (offered.trade !== trade) {
    return `trade ${offered.trade}, the job needs ${trade}`;
  }
  if (needsGasSafe(job) && !isGasSafe(contractor)) {
    return "not Gas Safe registered, and the job needs it";
  }
  return undefined;
}

function needsGasSafe(job: JobNeeds): boolean {
  return job.needsGasSafe || (job.trade !== null && normaliseTrade(job.trade).gasSafe);
}

function isGasSafe(contractor: Contractor): boolean {
  const named = GAS_SAFE.test(contractor.name) || GAS_SAFE.test(contractor.availability);
  return named || normaliseTrade(contractor.trade).gasSafe;
}

function normaliseTrade(raw: string): { trade: string; gasSafe: boolean } {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const synonym = SYNONYMS[key];
  return { trade: synonym?.trade ?? key, gasSafe: synonym?.gasSafe ?? false };
}

/** Best fit for the urgency first, then the higher rating, then the id (a stable order). */
function rankFor(candidates: Ranked[], input: ChoiceInput): Ranked[] {
  const byId = new Map(input.contractors.map((contractor) => [contractor.id, contractor]));
  const rating = (candidate: Ranked) => byId.get(candidate.contractorId)?.rating ?? 0;
  const fitOf = (candidate: Ranked) => fitScore(candidate.availability, input.urgency);
  const sorted = [...candidates].sort(
    (a, b) =>
      fitOf(a) - fitOf(b) || rating(b) - rating(a) || a.contractorId.localeCompare(b.contractorId),
  );
  return preferredFirst(sorted, input.preferred).map((candidate, index) => {
    const facts = {
      rank: index + 1,
      fits: fitOf(candidate) === FIT_MATCH,
      rating: rating(candidate),
    };
    return { ...candidate, reason: rankReason(candidate, facts, input) };
  });
}

/** The first preferred contractor still in the running (in the preferences' order) goes first. */
function preferredFirst(sorted: Ranked[], preferred: readonly Preference[] = []): Ranked[] {
  const running = preferred.map((preference) =>
    sorted.find((candidate) => candidate.contractorId === preference.contractorId),
  );
  const first = running.find((candidate) => candidate !== undefined);
  if (first === undefined) {
    return sorted;
  }
  return [first, ...sorted.filter((candidate) => candidate !== first)];
}

/** The preference that names this candidate, the most important first. */
function preferenceFor(candidate: Considered, preferred: readonly Preference[] = []) {
  return preferred.find((preference) => preference.contractorId === candidate.contractorId);
}

type RankFacts = { rank: number; fits: boolean; rating: number };

/** "#1: plumber, same_day fits emergency urgency, rating 4.8". */
function rankReason(candidate: Ranked, facts: RankFacts, input: ChoiceInput): string {
  const gas = needsGasSafe(input.job) ? " (Gas Safe)" : "";
  const fit = `${candidate.availability} ${facts.fits ? "fits" : "does not fit"}`;
  const trade = `${requiredTrade(input.job)}${gas}`;
  const line = `#${facts.rank}: ${trade}, ${fit} ${input.urgency} urgency, rating ${facts.rating}`;
  const preferred = preferenceFor(candidate, input.preferred);
  return preferred === undefined ? line : `${line}; ${preferred.why}`;
}
