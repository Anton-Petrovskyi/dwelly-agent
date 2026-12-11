// The trace page's routes: the cases list (with the cases that need a human on top), one
// case's page (its conversation, or its full timeline: case-page.ts) and one event's timeline.
// It only reads the database it is given, so the same app serves a live run or a finished one.

import { type Context, Hono } from "hono";
import type { Db } from "../../db/client";
import { needsHumanCases } from "../needs-human";
import { casePage, refreshFor } from "./case-page";
import { html } from "./html";
import { needsHumanView } from "./needs-human-view";
import { eventSources, listCases, runStats } from "./queries";
import { buildTimeline } from "./timeline";
import { casesView, page, statsView, timelineView } from "./views";

type AppOptions = { db: Db; worldKey: string };

const NOT_FOUND = 404 as const;

export function createUiApp({ db, worldKey }: AppOptions): Hono {
  const app = new Hono();

  app.get("/", (c) => {
    const body = casesView(listCases(db));
    const stats = statsView(worldKey, runStats(db));
    const needsHuman = needsHumanView(needsHumanCases(db));
    const refreshSeconds = refreshFor(c);
    return c.html(
      page({ title: "Cases", refreshSeconds, body: html`${stats}${needsHuman}${body}` }),
    );
  });

  app.get("/cases/:id", (c) => casePage(c, db));
  app.get("/events/:id", (c) => eventPage(c, db));
  return app;
}

function eventPage(c: Context, db: Db): Response {
  const sources = eventSources(db, c.req.param("id") ?? "");
  if (sources === undefined) {
    const body = timelineView({ title: "Not found", items: [] });
    return c.html(page({ title: "Not found", body }), NOT_FOUND);
  }
  const body = timelineView({ title: sources.title, items: buildTimeline(sources) });
  return c.html(page({ title: sources.title, body }));
}
