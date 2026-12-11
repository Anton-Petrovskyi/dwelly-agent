// One place that names each row's anchor on the full timeline, so the conversation view can
// link every bubble and status line to the step behind it (`?view=trace#trace-42`).

export const anchorFor = {
  event: (eventId: string) => `event-${eventId}`,
  trace: (traceId: number) => `trace-${traceId}`,
  outbox: (outboxId: string) => `outbox-${outboxId}`,
  workOrder: (workOrderId: string) => `order-${workOrderId}`,
};
