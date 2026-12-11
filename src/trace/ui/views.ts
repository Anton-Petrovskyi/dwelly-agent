// The pages as pure functions from data to HTML. All text goes through the `html` template, which
// escapes it: tenant messages are untrusted and must never become markup.

import { formatUsd } from "../spend";
import { stagesPassed } from "./conversation-stages";
import { type Html, html, trusted } from "./html";
import { journeyList } from "./journey-view";
import {
  OUR_CLASS,
  type PersonColour,
  personClass,
  personColours,
  recipientClass,
} from "./person-colours";
import type { CaseListRow, RunStats } from "./queries";
import { stageJourney } from "./stage-journey";
import { STYLE } from "./style";
import type { TimelineItem } from "./timeline";

type PageOptions = { title: string; refreshSeconds?: number; body: Html };

export function page({ title, refreshSeconds, body }: PageOptions): string {
  const refresh =
    refreshSeconds === undefined
      ? ""
      : html`<meta http-equiv="refresh" content="${refreshSeconds}">`;
  return html`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${refresh}<style>${trusted(STYLE)}</style></head><body>${body}</body></html>`
    .text;
}

export function statsView(worldKey: string, stats: RunStats): Html {
  const outbox =
    Object.entries(stats.outboxByStatus)
      .map(([status, n]) => `${status} ${n}`)
      .join(", ") || "empty";
  return html`<div class="stats">
    <span>world ${worldKey}</span><span>dry run: ${stats.dryRun ? "yes" : "no"}</span>
    <span>session ended: ${stats.sessionEnded ? "yes" : "no"}</span>
    <span>events: ${stats.eventCount}</span><span>outbox: ${outbox}</span>
    <span>model spend: ${formatUsd(stats.modelSpendUsd)}</span></div>`;
}

export function casesView(rows: CaseListRow[]): Html {
  const body = rows.map(caseRow);
  return html`<table><tr><th>Case</th><th>World id</th><th>Title</th><th>Urgency</th><th>Stage</th>
    <th>Attention</th><th>Reporter</th><th>Contractor</th><th>Cost / approved</th><th>Last activity</th></tr>
    ${body}</table>`;
}

function caseRow({ case: row, reporter, workOrder, stageTraces }: CaseListRow): Html {
  const flag = row.needsAttention ? html`<span class="flag">NEEDS ATTENTION</span>` : "";
  const cost =
    workOrder === undefined
      ? ""
      : `£${workOrder.costEstimateGbp ?? "?"} / ${workOrder.landlordApproved ?? "open"}`;
  return html`<tr><td><a href="/cases/${row.id}">${row.id}</a></td><td>${row.worldCaseId ?? ""}</td>
    <td>${row.title}</td><td>${row.urgency}</td>${stageCell(row, stagesPassed(stageTraces))}<td>${flag}</td>
    <td>${reporter ?? ""}</td><td>${workOrder?.contractorId ?? ""}</td><td>${cost}</td>
    <td>${row.updatedAt}</td></tr>`;
}

/** The stage, with a popover of the case's journey on hover or keyboard focus (pure CSS). */
function stageCell(row: CaseListRow["case"], stagesPassed: string[]): Html {
  const journey = journeyList(stageJourney(stagesPassed, row.stage), row.needsAttention);
  return html`<td class="stage-cell" tabindex="0">${row.stage}<div class="journey-pop" role="tooltip">${journey}</div></td>`;
}

type TimelineOptions = {
  title: string;
  items: TimelineItem[];
  nav?: Html;
  /** A case's person colours, shared with its conversation; else coloured in order on the page. */
  colours?: Map<string, PersonColour>;
  legend?: Html | string;
};

export function timelineView({ title, items, nav, colours, legend }: TimelineOptions): Html {
  const shared = colours ?? personColours(items.flatMap((item) => item.message?.actorId ?? []));
  const rows = items.map((item) => timelineRow(item, shared));
  const empty = items.length === 0 ? html`<p>Nothing recorded.</p>` : "";
  const links = nav ?? html`<p><a href="/">All cases</a></p>`;
  return html`${links}<h1>${title}</h1>${legend ?? ""}${empty}${rows}`;
}

function timelineRow(item: TimelineItem, colours: Map<string, PersonColour>): Html {
  const raw = JSON.stringify(item.raw, null, 2) ?? "null";
  return html`<details class="row ${item.kind}" id="${item.anchor}"><summary><span class="time">${item.time}</span><span class="badge">${item.kind}</span>${item.summary}${messageBlock(item, colours)}</summary><pre>${raw}</pre></details>`;
}

/**
 * A message's words, visible without opening the row; the raw row stays in the details. Theirs
 * take the writer's colour; ours stay neutral, edged with the recipient's colour.
 */
function messageBlock(item: TimelineItem, colours: Map<string, PersonColour>): Html | string {
  if (item.message === undefined) {
    return "";
  }
  const { subject, body, actorId } = item.message;
  const colour = colours.get(actorId);
  const ours = item.kind === "out";
  const classes = ours ? `${OUR_CLASS} ${recipientClass(colour)}` : personClass(colour);
  const label = ours ? html`<span class="role">Dwelly</span>` : "";
  const heading = subject === "" ? "" : html`<span class="subject">${subject}</span>`;
  return html`<span class="msg ${item.kind} ${classes}">${label}${heading}<span class="body">${body}</span></span>`;
}
