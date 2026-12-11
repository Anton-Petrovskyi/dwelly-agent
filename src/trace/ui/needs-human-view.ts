// The "needs a human" panel at the top of the cases page: each flagged case with its reason
// codes in plain words, how long it has waited in sim time, and a link to its trace. Every value
// goes through the escaping `html` template, like the rest of the page.

import { plainWords } from "../attention-reasons";
import { type NeedsHuman, simWait } from "../needs-human";
import { type Html, html } from "./html";

export function needsHumanView(rows: NeedsHuman[]): Html {
  if (rows.length === 0) {
    return html`<section class="needs-human"><h2>Needs a human</h2><p>No case needs a human.</p></section>`;
  }
  return html`<section class="needs-human"><h2>Needs a human (${rows.length})</h2>
    <table><tr><th>Case</th><th>Title</th><th>Stage</th><th>Why</th><th>Waiting (sim)</th></tr>
    ${rows.map(needsHumanRow)}</table></section>`;
}

function needsHumanRow(row: NeedsHuman): Html {
  return html`<tr><td><a href="/cases/${row.caseId}">${row.caseId}</a></td><td>${row.title}</td>
    <td>${row.stage}</td><td>${reasonList(row.reasons)}</td><td>${simWait(row.waitedMs)}</td></tr>`;
}

function reasonList(codes: string[]): Html {
  if (codes.length === 0) {
    return html`no reason code traced: open the trace`;
  }
  const items = codes.map((code) => html`<li><code>${code}</code>: ${plainWords(code)}</li>`);
  return html`<ul>${items}</ul>`;
}
