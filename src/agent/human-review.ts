// When a person has to take over a case (it is flagged `needs_attention`, whatever flagged it: a
// timer giving up, an outbox hook, a missing landlord), the reporter hears so once per case, in
// code-written words, with the safety block if the case's title names a hazard. It runs every
// loop turn, so every flagging path is covered in one place. A reporter who already heard a
// person is looking (a holding, throttle or no-contractor reply) is not told twice. Messages not
// meant for us and screened-out attacks never flag a case, so they never reach this.

import { and, eq, inArray } from "drizzle-orm";
import { CONTRACTOR_ROLE, LANDLORD_ROLE } from "../core/roles";
import { safetyAdviceFor } from "../core/safety-advice";
import { safetyKeywordRisk } from "../core/safety-keywords";
import { isSessionEnded } from "../db/agent-state";
import type { Queryable } from "../db/client";
import { caseMessages } from "../db/schema";
import { greetingFor, SIGN_OFF } from "../llm/draft-lines";
import {
  type CaseRow,
  openCases,
  type Person,
  recordSentMessage,
  reporterOf,
  stageOf,
} from "./case-store";
import { traceForCause } from "./cause";
import { messageKey } from "./send-message";
import { stageContextFor, type TurnContext } from "./turn-context";

const PURPOSE = "human_review";
export const HUMAN_REVIEW_LINE =
  "A member of our team is looking at this personally and will be in touch as soon as they can. If anything gets worse or becomes unsafe in the meantime, tell us straight away.";
/** Replies that already told the reporter a person is looking. */
const ALREADY_TOLD = [
  PURPOSE,
  "holding_reply",
  "throttle_reply",
  "safety_reply",
  "no_contractor_holding",
  "improvement_for_team",
];
const COUNTERPARTIES = [LANDLORD_ROLE, CONTRACTOR_ROLE];

export function tellReportersOfHumanReview(turn: TurnContext): void {
  if (isSessionEnded(turn.db)) {
    return; // nothing can be sent any more
  }
  for (const caseRow of openCases(turn.db).filter((row) => row.needsAttention)) {
    const reporter = reporterOf(turn.db, caseRow);
    if (reporter === undefined || COUNTERPARTIES.includes(reporter.role)) continue;
    if (wasTold(turn.db, caseRow.id, reporter.actorId)) continue;
    tell(turn, caseRow, reporter);
  }
}

function wasTold(db: Queryable, caseId: string, actorId: string): boolean {
  const row = db
    .select({ id: caseMessages.id })
    .from(caseMessages)
    .where(
      and(
        eq(caseMessages.caseId, caseId),
        eq(caseMessages.actorId, actorId),
        inArray(caseMessages.purpose, ALREADY_TOLD),
      ),
    )
    .get();
  return row !== undefined;
}

function tell(turn: TurnContext, caseRow: CaseRow, reporter: Person): void {
  const cause = { key: `attention:${caseRow.id}`, simMs: turn.simMs };
  const ctx = stageContextFor(turn, cause);
  const localKey = messageKey("reporter", PURPOSE);
  turn.db.transaction((tx) => {
    const body = {
      subject: "A person is looking at your report",
      body: noticeText(caseRow, reporter),
    };
    const request = { actorId: reporter.actorId, body };
    ctx.enqueue(localKey, { kind: "send_message", caseId: caseRow.id, request });
    const sent = { key: `${cause.key}:${localKey}`, caseId: caseRow.id, actorId: reporter.actorId };
    const about = {
      stage: stageOf(caseRow),
      purpose: PURPOSE,
      proactive: false,
      simMs: turn.simMs,
    };
    recordSentMessage(tx, { ...sent, ...about }, turn.now());
    const reasons = ["TENANT_TOLD_HUMAN_REVIEW"];
    traceForCause(tx, cause, caseRow.id)("case.reporter_told", { reasons }, turn.now());
  });
}

/** Greeting, the safety block for a hazard the title names, the line, sign-off. */
function noticeText(caseRow: CaseRow, reporter: Person): string {
  const risk = safetyKeywordRisk(caseRow.title);
  const block = risk === undefined ? undefined : safetyAdviceFor(risk);
  const parts = [greetingFor(reporter.name, reporter.role), block, HUMAN_REVIEW_LINE, SIGN_OFF];
  return parts.filter((part) => part !== undefined).join("\n\n");
}
