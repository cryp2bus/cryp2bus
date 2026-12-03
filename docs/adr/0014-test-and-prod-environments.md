# ADR 0014: TEST and PROD environments

- Status: Accepted (owner approved 3 Dec 2026; TEST project and TEST site created)
- Context: Only one Supabase project and one site exist; development happens against production.
- Decision: TEST is a second Supabase project in Frankfurt plus a separate static site (separate repository Pages URL first, test.cryp2bus.com later after the owner adds a CNAME). Local Supabase in CI runs unit, pgTAP and e2e tests. Migrations flow develop → TEST automatically, main → PROD by a manual workflow with owner approval. TEST uses synthetic data, provider sandboxes, e-mail log or allowlist. Supabase Branching is used only if per-PR databases are needed.
- Consequences: A small recurring cost for the second project (confirm in billing). Two sets of secrets with identical names. No production data in TEST.
