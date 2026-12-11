// What the agent creates in the fake world: cases, work orders and the messages it sends.
// Each change schedules the reaction a real actor would have (reactions.ts) on the feed, a
// reaction delay later. A lookup that fails returns NotFound instead of throwing, so the
// HTTP layer decides the 404.

import { randomUUID } from "node:crypto";
import type { components } from "../world/openapi.gen";
import type { Cast } from "./cast";
import type { EventFeed } from "./event-feed";
import {
  actorReply,
  caseUpdated,
  contractorDecision,
  landlordAcknowledgement,
  visitConfirmation,
} from "./reactions";
import type { ContractorBehaviour, Scenario, TimelineEntry } from "./scenario-schema";
import type { SimClock } from "./sim-clock";

type Schemas = components["schemas"];

// ASSUMED: a contractor the scenario doesn't script accepts the job.
const DEFAULT_BEHAVIOUR: ContractorBehaviour = { response: "accept" };

const WORK_ORDER_STATUS_BY_EVENT: Record<string, Schemas["WorkOrder"]["status"] | undefined> = {
  "work_order.accepted": "accepted",
  "work_order.declined": "declined",
};

/** What a lookup failed on, e.g. "case 123"; the app turns it into a 404. */
export type NotFound = { notFound: string };

type SentMessage = { sim_ms: number; actor_id: string; subject?: string; body: string };

type RecordsOptions = {
  scenario: Scenario;
  clock: SimClock;
  feed: EventFeed;
  cast: Cast;
  reactionDelayMs: number;
};

export class Records {
  readonly cases = new Map<string, Schemas["Case"]>();
  readonly workOrders = new Map<string, Schemas["WorkOrder"]>();
  readonly sentMessages: SentMessage[] = [];
  private readonly options: RecordsOptions;

  constructor(options: RecordsOptions) {
    this.options = options;
  }

  createCase(input: Schemas["CaseCreate"]): Schemas["Case"] {
    const timestamp = this.simTimestamp();
    const simCase: Schemas["Case"] = {
      id: randomUUID(),
      title: input.title,
      description: input.description ?? null,
      urgency: input.urgency,
      property_id: input.property_id ?? null,
      status: "open",
      created_at: timestamp,
      updated_at: timestamp,
    };
    this.cases.set(simCase.id, simCase);
    this.react(landlordAcknowledgement(this.options.cast.landlord, simCase, this.reactionAt()));
    return simCase;
  }

  patchCase(id: string, changes: Schemas["CasePatch"]): Schemas["Case"] | NotFound {
    const existing = this.cases.get(id);
    if (existing === undefined) {
      return { notFound: `case ${id}` };
    }
    const updated = { ...existing, ...changes, updated_at: this.simTimestamp() };
    this.cases.set(id, updated);
    this.react(caseUpdated(id, changes, this.reactionAt()));
    return updated;
  }

  createWorkOrder(input: Schemas["WorkOrderCreate"]): Schemas["WorkOrder"] | NotFound {
    if (!this.cases.has(input.case_id)) {
      return { notFound: `case ${input.case_id}` };
    }
    const contractor = this.options.cast.findContractor(input.contractor_id);
    if (contractor === undefined) {
      return { notFound: `contractor ${input.contractor_id} (see GET /contractors)` };
    }
    const workOrder = newWorkOrder(input, this.simTimestamp());
    this.workOrders.set(workOrder.id, workOrder);
    const behaviour = this.options.scenario.contractor_behaviour?.[contractor.id];
    const decision = contractorDecision(
      contractor,
      behaviour ?? DEFAULT_BEHAVIOUR,
      workOrder,
      this.reactionAt(),
    );
    for (const event of decision) {
      this.react(event);
    }
    return workOrder;
  }

  patchWorkOrder(id: string, changes: Schemas["WorkOrderUpdate"]): Schemas["WorkOrder"] | NotFound {
    const existing = this.workOrders.get(id);
    if (existing === undefined) {
      return { notFound: `work order ${id}` };
    }
    const updated = { ...existing, ...changes };
    this.workOrders.set(id, updated);
    // ASSUMED: only a slot on an accepted order triggers a confirmation; otherwise silence.
    const contractor = this.options.cast.findContractor(updated.contractor_id);
    if (changes.slot !== undefined && updated.status === "accepted" && contractor !== undefined) {
      this.react(visitConfirmation(contractor, updated, this.reactionAt()));
    }
    return updated;
  }

  /** Every message gets exactly one reply (spec), unless the scenario has the actor fall silent. */
  sendMessage(actorId: string, message: Schemas["ActorMessage"]): NotFound | undefined {
    const actor = this.options.cast.find(actorId);
    if (actor === undefined) {
      return { notFound: `actor ${actorId}` };
    }
    this.sentMessages.push({ sim_ms: this.options.clock.simMs(), actor_id: actorId, ...message });
    const reply = this.options.cast.nextReplyText(actor);
    if (reply !== undefined) {
      this.react(actorReply(actor, reply, message.subject, this.reactionAt()));
    }
    return undefined;
  }

  /** The world's own record follows its feed: an order is accepted once the event is out. */
  applyReleased(entry: TimelineEntry): void {
    const status = WORK_ORDER_STATUS_BY_EVENT[entry.type];
    const workOrderId = entry.payload.work_order_id;
    if (status === undefined || typeof workOrderId !== "string") {
      return;
    }
    const workOrder = this.workOrders.get(workOrderId);
    if (workOrder !== undefined) {
      this.workOrders.set(workOrderId, { ...workOrder, status });
    }
  }

  private react(entry: TimelineEntry): void {
    this.options.feed.schedule(entry);
  }

  private reactionAt(): number {
    return this.options.clock.simMs() + this.options.reactionDelayMs;
  }

  private simTimestamp(): string {
    const { clock } = this.options;
    return clock.timestampAt(clock.simMs());
  }
}

function newWorkOrder(input: Schemas["WorkOrderCreate"], createdAt: string): Schemas["WorkOrder"] {
  return {
    id: randomUUID(),
    case_id: input.case_id,
    contractor_id: input.contractor_id,
    slot: input.slot ?? null,
    status: "pending",
    cost_estimate_gbp: input.cost_estimate_gbp ?? null,
    landlord_approved: null,
    created_at: createdAt,
  };
}
