# ADR 0016: State changes only through guarded database functions

- Status: Proposed
- Context: Prototype clients write entities directly; ActivateTrade is check-then-act without locks; TradeAction has no state guard.
- Decision: Client roles have no INSERT/UPDATE on state tables. Every transition is a security definer function that locks rows (select for update), validates the allowed transition table, checks actor role and party membership, writes an event and audit row, and queues notifications. Terminal states are immutable. Expiry is a pg_cron job.
- Consequences: More SQL, far fewer integrity bugs; testable with pgTAP and parallel-call tests.
