// The links at the top of a case page: its conversation, and its full timeline with all steps
// or the dialogue only. Every link keeps `?refresh`, so a shared screen keeps reloading.

import { type Html, html } from "./html";

export type CaseView = "conversation" | "trace" | "dialogue";

type NavOptions = { caseId: string; view: CaseView; refresh: boolean };

const VIEW_QUERY: Readonly<Record<CaseView, string[]>> = {
  conversation: [],
  trace: ["view=trace"],
  dialogue: ["view=trace", "only=dialogue"],
};

const LINKS: readonly [view: CaseView, label: string][] = [
  ["conversation", "Conversation"],
  ["trace", "Full timeline: all steps"],
  ["dialogue", "Full timeline: dialogue only"],
];

export function caseUrl({ caseId, view, refresh }: NavOptions): string {
  const query = [...VIEW_QUERY[view], ...(refresh ? ["refresh"] : [])];
  const search = query.length === 0 ? "" : `?${query.join("&")}`;
  return `/cases/${encodeURIComponent(caseId)}${search}`;
}

export function caseNav(options: NavOptions): Html {
  const links = LINKS.map(([view, label]) => {
    if (view === options.view) {
      return html`<span class="active" aria-current="page">${label}</span>`;
    }
    return html`<a href="${caseUrl({ ...options, view })}">${label}</a>`;
  });
  return html`<nav class="case-nav"><a href="/">All cases</a>${links}</nav>`;
}
