# ADR 0003: Edge functions for public intake and integrations

- Status: Accepted (implemented)
- Context: Landing applications must be stored without exposing the table; email and rates need secrets.
- Decision: `cryp2bus-lead` (public, origin allowlist), `c2b-notify` (JWT or cron secret), `c2b-cron` (cron secret). Future webhooks follow the same pattern with signature checks.
- Consequences: Secrets stay server-side; functions are small and replaceable; function code in the repo can drift from deployed versions (live: lead v9, notify v10, cron v6), so deploys must be tracked.
