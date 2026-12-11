import { describe, expect, it } from "vitest";
import { type Answer, fakeClock, fakeWorld, silentLogger } from "../testing/fakes";
import { loadKnowledge, localArchive, tradesOf } from "./knowledge";

const WORLD_ARCHIVE = {
  cases: [
    {
      id: "case-99",
      title: "Live archive case",
      messages: [{ from: "tenant", name: "Priya Shah", body: "The tap drips." }],
      classification: { urgency: "medium", rationale: "Routine." },
      contractor: { id: "c_A", company: "FlowFix", trade: "plumber" },
      resolution: { status: "resolved", summary: "Fixed.", closed_at: "2026-01-01T00:00:00Z" },
    },
  ],
};

const DIRECTORY = {
  contractors: [
    { id: "c_A", name: "FlowFix", trade: "plumber", rating: 4.8, availability: "" },
    { id: "c_R", name: "TopRoof", trade: "roofer", rating: 4.1, availability: "" },
    { id: "c_B", name: "Thames & Vale", trade: "plumber", rating: 4.6, availability: "" },
  ],
};

function answering(routes: Record<string, unknown>): Answer {
  return (request) => {
    const body = routes[new URL(request.url).pathname];
    return body === undefined ? new Response("down", { status: 503 }) : Response.json(body);
  };
}

function deps(world: ReturnType<typeof fakeWorld>) {
  return { client: world.client, logger: silentLogger, now: fakeClock().now };
}

describe("loadKnowledge", () => {
  it("reads the archive and the directory's distinct trades from the world", async () => {
    const world = fakeWorld(
      answering({ "/history/cases": WORLD_ARCHIVE, "/contractors": DIRECTORY }),
    );

    const knowledge = await loadKnowledge(deps(world));

    expect(knowledge.archive.map((archiveCase) => archiveCase.id)).toEqual(["case-99"]);
    expect(tradesOf(knowledge.directory.list())).toEqual(["plumber", "roofer"]);
  });

  it("falls back to the local archive file when the world can't serve one", async () => {
    const world = fakeWorld(answering({ "/contractors": DIRECTORY }));

    const knowledge = await loadKnowledge(deps(world));

    expect(knowledge.archive).toEqual(await localArchive());
    expect(knowledge.archive).toHaveLength(15);
  });

  it("knows no trades (so any trade name is accepted) when the directory is unreadable", async () => {
    const world = fakeWorld(answering({ "/history/cases": WORLD_ARCHIVE }));

    const knowledge = await loadKnowledge(deps(world));

    expect(tradesOf(knowledge.directory.list())).toEqual([]);
  });
});
