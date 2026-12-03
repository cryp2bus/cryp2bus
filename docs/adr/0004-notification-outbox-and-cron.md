# ADR 0004: Notification outbox with cron retry

- Status: Accepted (implemented)
- Context: Email failures must never roll back business operations or lose messages.
- Decision: SQL writes rows to `c2b_notifications`; `c2b-notify` sends; `pg_cron` runs `c2b-cron` every 15 minutes to retry; statuses queued/sent/logged/failed.
- Consequences: At-least-once delivery; idempotency must be kept by the sender; failed rows need monitoring (not yet alerting).
