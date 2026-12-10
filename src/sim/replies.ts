// The sim's HTTP replies in the API's error shape `{ error, details?, hint? }`: validation
// failures, 404s and the fault gate's rejections. Kept apart from the routes so the wording a
// real world would use (all ASSUMED except `validation_failed`) sits in one place.

import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import type { components } from "../world/openapi.gen";
import type { MutationRejection } from "./fault-gate";
import type { NotFound } from "./records";

type ApiError = components["schemas"]["Error"];

export type Reply = { status: ContentfulStatusCode; body: object };

export function replyOrNotFound(status: ContentfulStatusCode, result: object | NotFound): Reply {
  if ("notFound" in result) {
    return { status: 404, body: apiError("not_found", `No ${result.notFound}.`) };
  }
  return { status, body: result };
}

export function rejectionReply(rejection: MutationRejection): Reply {
  if (rejection.reason === "session_ended") {
    return {
      status: 403,
      body: apiError(
        "session_ended",
        "The session has ended: mutations are closed, reads still work.",
      ),
    };
  }
  const hint = `Too many world-changing requests; retry in ${rejection.retryInSeconds} seconds.`;
  return { status: 429, body: apiError("rate_limited", hint) };
}

export function invalidBody(error: z.ZodError, hint: string): Reply {
  return { status: 400, body: validationError(error, hint) };
}

function validationError(error: z.ZodError, hint: string): ApiError {
  const details = error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
  return { error: "validation_failed", details, hint };
}

export function apiError(error: string, hint: string): ApiError {
  return { error, hint };
}
