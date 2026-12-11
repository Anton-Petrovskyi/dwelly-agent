// The text a world case carries: a title and a description written from the understanding of
// the problem as it stands, with the reason for its urgency. One place, so opening a case and
// correcting it later write the same shape. Pure: no IO.

import type { Understanding, Urgency } from "../llm/understanding";

/** The API's limits on a case's title and description. */
export const MAX_TITLE = 300;
const MAX_DESCRIPTION = 10_000;

export type CaseText = { title: string; description: string };

export function caseText(understanding: Understanding, urgency: Urgency): CaseText {
  const { issue_summary, urgency_rationale } = understanding;
  const description = `${issue_summary}\n\nWhy ${urgency}: ${urgency_rationale}`;
  return {
    title: issue_summary.slice(0, MAX_TITLE),
    description: description.slice(0, MAX_DESCRIPTION),
  };
}
