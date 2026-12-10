// The contractor directory the fake world serves when a scenario doesn't bring its own.
// The first four companies come from the archive (docs/api/history.json), so archive-based
// reasoning carries over; the fifth is a weaker plumber, so a decline has a fallback.
// ASSUMED: ids, ratings and availability text are made up (availability is free text, as live).

import type { components } from "../world/openapi.gen";

type Contractor = components["schemas"]["Contractor"];

export const DEFAULT_CONTRACTORS: Contractor[] = [
  {
    id: "c_A",
    name: "FlowFix Plumbing Ltd",
    trade: "plumber",
    rating: 4.8,
    availability: "Mon-Sat 7am-7pm; same-day emergency call-outs",
  },
  {
    id: "c_B",
    name: "Thames & Vale Plumbing",
    trade: "plumber",
    rating: 4.6,
    availability: "Gas Safe registered. Weekdays 8am-6pm, next-day slots usually free",
  },
  {
    id: "c_C",
    name: "Bright Spark Electrical",
    trade: "electrician",
    rating: 4.5,
    availability: "Mon-Fri 8am-5pm; emergency call-outs until 10pm",
  },
  {
    id: "c_D",
    name: "SecureFit Locks",
    trade: "locksmith",
    rating: 4.3,
    availability: "24/7 for lock-outs and unsecured doors or windows",
  },
  {
    id: "c_E",
    name: "Budget Plumb & Drain",
    trade: "plumber",
    rating: 3.4,
    availability: "Usually booked 3-4 days ahead; no evenings or weekends",
  },
];
