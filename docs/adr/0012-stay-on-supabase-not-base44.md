# ADR 0012: Stay on Supabase, do not move the product to Base44

- Status: Proposed
- Context: The client prototype runs on Base44 (managed entities, functions, auth). Our production cabinet runs on Supabase.
- Decision: Keep Supabase Postgres/RLS/Auth/Storage/Edge Functions. Use the prototype as a design reference and port logic. Reasons: (1) EU region we control; (2) rules enforced by the database with constraints, row locks and transactions, which Base44 entities do not offer; (3) SQL migrations, tests and separate TEST/PROD projects; (4) auditability and export; (5) already built and tested (155 tests); (6) fewer vendors and lower lock-in; (7) Base44 access rules are per entity by e-mail and several entities have none.
- Consequences: Porting cost for the marketplace (see GAP_ANALYSIS). The client may ask for the Base44 app to stay as a demo only; it must not hold real data.
