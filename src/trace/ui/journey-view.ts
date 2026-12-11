// A case's journey as a list: stages passed (muted, ticked), the current one (highlighted,
// red-tinted when a person must look) and the ones still expected (dimmed), or "end of
// journey". The cases list's popover and the conversation's progress line both render it.

import { type Html, html } from "./html";
import type { StageJourney } from "./stage-journey";

export function journeyList(journey: StageJourney, needsPerson: boolean): Html {
  const previous = journey.previous.map((stage) => html`<li class="done">✓ ${stage}</li>`);
  const flagged = needsPerson ? " needs-person" : "";
  const current = html`<li class="current${flagged}" aria-current="step">${journey.current}</li>`;
  const next = journey.ended
    ? html`<li class="end">end of journey</li>`
    : journey.next.map((stage) => html`<li class="next">${stage}</li>`);
  return html`<ol class="journey">${previous}${current}${next}</ol>`;
}
