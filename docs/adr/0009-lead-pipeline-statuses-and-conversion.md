# ADR 0009: Lead pipeline statuses

- Status: Proposed
- Decision: Leads follow `new → contacted → invited → kyb → active`, with `rejected` as a terminal state; enforced by a CHECK constraint and a status-change function with history; leads convert to a company by email match at sign-up.
- Consequences: Clean reporting for ops and the client; requires a back-office "Applications" section.
