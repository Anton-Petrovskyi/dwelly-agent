// Renders a case's conversation: the header card, the journey line, the legend, then the thread,
// with others' messages on the left in their own colour, ours on the right in our neutral tint
// edged with the recipient's colour, and status lines centred. Every value goes through the
// escaping `html` template: message bodies are untrusted input.

import { simClock } from "../format";
import type {
  CaseHeader,
  Conversation,
  ConversationItem,
  InboundMessage,
  OutboundMessage,
  StatusRow,
} from "./conversation-types";
import { type Html, html } from "./html";
import { journeyList } from "./journey-view";
import { OUR_CLASS, type PersonColour, personClass, recipientClass } from "./person-colours";

type ViewOptions = {
  nav: Html;
  title: string;
  /** The full timeline's address; each row links to its anchor there. */
  traceUrl: string;
  /** Each person's colour on this case, shared with the full timeline. */
  colours: Map<string, PersonColour>;
  legend: Html | string;
};

type RowParts = { link: Html; colours: Map<string, PersonColour> };

export function conversationView(conversation: Conversation, options: ViewOptions): Html {
  const { header, journey, items } = conversation;
  const flagged = header.attention.length > 0;
  const rows = items.map((item) => threadRow(item, options));
  const empty = items.length === 0 ? html`<p>Nothing said yet.</p>` : "";
  return html`${options.nav}<h1>${options.title}</h1>${headerCard(header)}
    <div class="progress">${journeyList(journey, flagged)}</div>${options.legend}
    <div class="thread">${empty}${rows}</div>`;
}

function headerCard(header: CaseHeader): Html {
  const fields: [string, string | undefined][] = [
    ["Urgency", header.urgency],
    ["Stage", header.stage],
    ["World status", header.status],
    ["Contractor", header.contractor],
    ["Slot", header.slot],
    ["Cost", header.cost],
    ["Approval", header.approved],
  ];
  const shown = fields.filter(([, value]) => value !== undefined && value !== "");
  const cells = shown.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`);
  return html`<section class="case-card"><h2>${header.title}</h2><dl>${cells}</dl>${attentionLine(header)}</section>`;
}

function attentionLine(header: CaseHeader): Html | string {
  if (header.attention.length === 0) {
    return "";
  }
  const reasons = header.attention.map(
    (reason) => html`<li>${reason.words} <code>${reason.code}</code></li>`,
  );
  return html`<div class="needs-person-line"><strong>Needs a person</strong><ul>${reasons}</ul></div>`;
}

function threadRow(item: ConversationItem, options: ViewOptions): Html {
  const link = html`<a class="to-trace" href="${options.traceUrl}#${item.anchor}">trace</a>`;
  const parts = { link, colours: options.colours };
  if (item.kind === "in") {
    return inboundBubble(item, parts);
  }
  return item.kind === "out" ? outboundBubble(item, parts) : statusLine(item, link);
}

function inboundBubble(item: InboundMessage, { link, colours }: RowParts): Html {
  const person = personClass(colours.get(item.actorId));
  const merged = item.merged ? html`<span class="tag">merged</span>` : "";
  return html`<div class="bubble from ${person}"><div class="meta">
    <span class="role">${item.role}</span> <b>${item.name}</b> · ${item.channel} ·
    <span class="time">${simClock(item.simMs)}</span>${merged}${link}</div>
    ${messageText(item.subject, item.body)}</div>`;
}

function outboundBubble(item: OutboundMessage, { link, colours }: RowParts): Html {
  const recipient = recipientClass(colours.get(item.toId));
  const purpose = item.purpose === null ? "" : html` · ${item.purpose}`;
  const writer = item.writtenBy === null ? "" : html` · written by ${item.writtenBy}`;
  const state = item.delivery.replace(/[^a-z]+/g, "-");
  return html`<div class="bubble ours ${OUR_CLASS} ${recipient}"><div class="meta">
    <span class="role">Dwelly</span> to <b>${item.to}</b>${purpose} ·
    <span class="time">${simClock(item.simMs)}</span> ·
    <span class="delivery delivery-${state}">${item.delivery}</span>${writer}${link}</div>
    ${messageText(item.subject, item.body)}</div>`;
}

function statusLine(item: StatusRow, link: Html): Html {
  const flag = item.flag ? " flag-line" : "";
  const codes = item.codes.map((code) => html`<code>${code}</code>`);
  return html`<div class="status-line${flag}"><span class="time">${simClock(item.simMs)}</span>
    ${item.text} ${codes} ${link}</div>`;
}

function messageText(subject: string, body: string): Html {
  const heading = subject === "" ? "" : html`<div class="subject">${subject}</div>`;
  return html`${heading}<div class="body">${body}</div>`;
}
