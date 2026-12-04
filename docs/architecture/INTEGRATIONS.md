# Cryp2bus — Integrations

Rule: compliance capabilities are bought from specialised vendors. We never build identity verification,
document forensics, sanctions lists or blockchain analytics ourselves. Vendor selection and commercial terms
are to be confirmed with the owner and counsel; prices are not stated here and must be quoted.

## 1. KYC / KYB provider

| Criterion | Sumsub (recommended) | Onfido (Entrust) | Comment |
| --- | --- | --- | --- |
| Corporate verification (KYB) | Yes, company flow with directors/UBOs | KYC strong; KYB via partners/Studio | Need one vendor for both |
| Integration effort | Hosted WebSDK + REST + webhooks, free sandbox | SDK + API | Both fit an edge-function backend |
| Sanctions / PEP / adverse media | Included as AML screening product | Add-on / partners | One contract is cheaper |
| Crypto-sector familiarity | Widely used by exchanges | Used | Confirm acceptance of VASP use case |
| Pricing model | Per verification, no self-hosting; quote needed | Quote needed | Request quotes from both |

**Recommendation: Sumsub** — one vendor for KYC (directors, UBOs) and KYB (company), sanctions/PEP screening,
hosted verification flow (no document handling in our code), webhooks and sandbox. This is the cheapest and
fastest path. Onfido remains the fallback if the quote or the VASP due-diligence outcome is unfavourable.
Contracting entity (Teleport or white-label partner) and whether the white-label partner already has a provider
whose account can be reused: **TBC by counsel / owner**.

Flow: server creates an applicant (edge function, secret key) → returns SDK token → client completes verification
in the provider UI → signed webhook → `c2b-kyb-webhook` updates `kyb_cases`. We store provider applicant id, status,
verdict and review date; documents stay with the provider (minimises GDPR scope). Whether we must also keep copies
is **TBC by counsel**.

## 2. KYT and sanctions screening

| Option | Fit | Note |
| --- | --- | --- |
| Chainalysis (KYT / Address Screening) | Industry standard, strong regulator acceptance | Enterprise quote, minimums likely |
| Elliptic (Lens / Navigator) | Comparable, API-first | Enterprise quote |
| Lighter vendors (e.g. Scorechain, AMLBot class) | Lower entry cost for low volume | Check regulator acceptance with counsel |

Recommendation: because all movements are manual and volume is low at start, begin with **address screening via
API at two points** (beneficiary approval; before maker confirms an execution) and ask Chainalysis and Elliptic
for a low-volume quote; if either has an entry plan, choose the cheaper with an adapter so the choice is reversible.
Screening result is stored as `screenings` (provider, result, external ref); a `review` or `blocked` result blocks
the checker's confirm button until compliance records a decision. Acceptable vendor and thresholds: **TBC by counsel**.

## 3. Email

- **Resend** (live since 2 Dec 2026): domain `cryp2bus.com` verified, sender `Cryp2bus <b2b@cryp2bus.com>`, `C2B_EMAIL_MODE=live`; also used as Supabase Auth SMTP.
- Outbox pattern: `c2b_notifications` table, `c2b-notify` function, 15-minute retry. No message text from deal chat in emails.
- Improvements: webhook for bounces/complaints → mark rows failed; key scoped to the domain; DMARC progression (DNS change by owner).
- **ImprovMX**: inbound forwarding of `@cryp2bus.com` aliases to staff mailboxes (no sending). Not a system of record.
- Fallback: any SMTP provider behind the same `c2b-notify` adapter.

## 4. Monitoring and observability

| Need | Choice (cheap) |
| --- | --- |
| Uptime of site and lead endpoint | `leads-keepalive.yml` (live, daily); add external pinger with email alert (free tier) |
| Edge function errors | Supabase function logs + a `c2b_notifications` failure alert to ops |
| Queue health | SQL check: queued rows older than 30 min → alert email via `c2b-cron` |
| Frontend errors | Sentry free tier or equivalent, EU region, PII scrubbing |
| Database | Supabase advisors (security and performance) weekly; `pg_cron` job run history |
| Audit | Review dashboard in back office (target) |

## 5. Webhook design (all inbound providers)

1. Dedicated edge function per provider, JWT verification off, authenticity by **HMAC signature** with the provider secret and timestamp window.
2. Store the raw event in `provider_events(event_id PK, provider, payload, received_at)` first; duplicate `event_id` is acknowledged and ignored (idempotency).
3. Process in a SQL function (`security definer`) so state transitions follow the same rules as UI actions; write `audit_log`.
4. Return 2xx quickly; failures retried by the provider; unprocessed events reprocessed by `c2b-cron`.
5. Never trust payload for authorisation: re-fetch the applicant status from the provider API before approving anything.
6. Alert on events that fail processing for more than one retry cycle.

## 6. Adapter pattern

```mermaid
flowchart LR
  core["Core SQL functions\nkyb_cases, screenings"] --> iface["Adapter interface (TypeScript, edge function)\ncreateApplicant, getStatus, parseWebhook, screenAddress"]
  iface --> sumsub["SumsubAdapter"]
  iface --> onfido["OnfidoAdapter (fallback)"]
  iface --> chain["ChainalysisAdapter"]
  iface --> ell["EllipticAdapter"]
  iface --> mock["MockAdapter (tests, sandbox)"]
```

Provider name is a column on the case/screening, so a vendor change does not need a schema change.

## 7. Status on 4 Dec 2026
- Adapters implemented behind `KybProvider` / `KytProvider` (see COMPLIANCE_PROVIDERS.md): mock (Sumsub-shaped KYB, signed webhook), Sumsub, mock KYT, Chainalysis, Elliptic.
- TEST runs the mock providers. The Sumsub and KYT vendor classes are written against the public API descriptions and must be validated against the vendor sandbox once access exists.
- Risk thresholds used to map vendor scores to clear / review / blocked are a proposal: **to be confirmed by counsel**.
