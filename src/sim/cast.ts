// The people in the fake world: whoever the timeline shows, the contractor directory and a
// landlord. It answers "who is this id?" and "what does this person say back?", so records
// and reactions never have to know where an actor came from.

import type { components } from "../world/openapi.gen";
import { DEFAULT_CONTRACTORS } from "./default-contractors";
import { cannedReply } from "./reactions";
import type { Actor, Scenario, TimelineEntry } from "./scenario-schema";

type Schemas = components["schemas"];

// ASSUMED: a landlord exists even when the timeline never shows one, so POST /cases has someone to notify.
const DEFAULT_LANDLORD: Actor = { id: "landlord", role: "landlord", name: "The landlord" };
const DEFAULT_CONTRACTOR_ROLE = "contractor";

export class Cast {
  readonly contractors: Schemas["Contractor"][];
  readonly landlord: Actor;
  private readonly scenario: Scenario;
  private readonly actors = new Map<string, Actor>();
  private readonly repliesUsed = new Map<string, number>();

  constructor(scenario: Scenario) {
    this.scenario = scenario;
    this.contractors = scenario.contractors ?? DEFAULT_CONTRACTORS;
    this.landlord = findLandlord(scenario.timeline) ?? DEFAULT_LANDLORD;
    this.registerActors();
  }

  find(id: string): Actor | undefined {
    return this.actors.get(id);
  }

  /** Contractors come only from the directory, which is what GET /contractors serves. */
  findContractor(id: string): Actor | undefined {
    const contractor = this.contractors.find((candidate) => candidate.id === id);
    return contractor === undefined ? undefined : this.actors.get(contractor.id);
  }

  /**
   * The actor's next scripted reply, then a canned one once the script runs out; undefined
   * when the scenario has the actor fall silent after its script.
   */
  nextReplyText(actor: Actor): string | undefined {
    const script = this.scenario.actors?.[actor.id];
    const used = this.repliesUsed.get(actor.id) ?? 0;
    this.repliesUsed.set(actor.id, used + 1);
    const scripted = script?.replies?.[used];
    if (scripted !== undefined || script?.silent_after_script === true) {
      return scripted;
    }
    return cannedReply(actor);
  }

  private registerActors(): void {
    for (const entry of this.scenario.timeline) {
      if (entry.actor !== null) {
        this.actors.set(entry.actor.id, entry.actor);
      }
    }
    for (const contractor of this.contractors) {
      this.actors.set(contractor.id, {
        id: contractor.id,
        role: this.scenario.contractor_role ?? DEFAULT_CONTRACTOR_ROLE,
        name: contractor.name,
      });
    }
    this.actors.set(this.landlord.id, this.landlord);
  }
}

function findLandlord(timeline: TimelineEntry[]): Actor | undefined {
  const entry = timeline.find((candidate) => candidate.actor?.role === "landlord");
  return entry?.actor ?? undefined;
}
