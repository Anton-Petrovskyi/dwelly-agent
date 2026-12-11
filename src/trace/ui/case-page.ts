// One case's page in its three views: the conversation (the default), the full timeline with
// every step (`?view=trace`), or that timeline's messages only (`?view=trace&only=dialogue`).
// `?refresh` reloads any of them every few seconds. All three give a person the same colour.

import type { Context } from "hono";
import type { Db } from "../../db/client";
import { type CaseView, caseNav, caseUrl } from "./case-nav";
import { buildConversation } from "./conversation";
import type { Conversation } from "./conversation-types";
import { conversationView } from "./conversation-view";
import { casePeople, legendView } from "./people";
import { personColours } from "./person-colours";
import { caseSources } from "./queries";
import { buildTimeline, dialogueOnly } from "./timeline";
import { page, timelineView } from "./views";

const REFRESH_SECONDS = 5;
const NOT_FOUND = 404 as const;

/** The reload interval when the page was asked for with `?refresh`. */
export function refreshFor(c: Context): number | undefined {
  return c.req.query("refresh") === undefined ? undefined : REFRESH_SECONDS;
}

export function casePage(c: Context, db: Db): Response {
  const caseId = c.req.param("id") ?? "";
  const refreshSeconds = refreshFor(c);
  const sources = caseSources(db, caseId);
  if (sources === undefined) {
    const body = timelineView({ title: "Not found", items: [] });
    return c.html(page({ title: "Not found", refreshSeconds, body }), NOT_FOUND);
  }
  const options = { caseId, view: viewOf(c), refresh: refreshSeconds !== undefined };
  const nav = caseNav(options);
  const { title } = sources;
  const conversation = buildConversation(sources);
  const { colours, legend } = caseColours(conversation);
  if (options.view === "conversation") {
    const traceUrl = caseUrl({ ...options, view: "trace" });
    const view = { nav, title, traceUrl, colours, legend };
    return c.html(page({ title, refreshSeconds, body: conversationView(conversation, view) }));
  }
  const all = buildTimeline(sources);
  const dialogue = options.view === "dialogue";
  const timeline = dialogue
    ? { title, items: dialogueOnly(all), nav, colours, legend }
    : { title, items: all, nav, colours };
  return c.html(page({ title, refreshSeconds, body: timelineView(timeline) }));
}

/** One colour per person, in the order they first appear in the conversation, for all views. */
function caseColours(conversation: Conversation) {
  const people = casePeople(conversation.items);
  const colours = personColours(people.map((person) => person.id));
  const weWrote = conversation.items.some((item) => item.kind === "out");
  return { colours, legend: legendView({ people, colours, weWrote }) };
}

function viewOf(c: Context): CaseView {
  if (c.req.query("view") !== "trace") {
    return "conversation";
  }
  return c.req.query("only") === "dialogue" ? "dialogue" : "trace";
}
