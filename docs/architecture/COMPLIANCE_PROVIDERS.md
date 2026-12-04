# Compliance providers (KYB / KYT) and form protection — Phase 5, 4 Dec 2026

Status: **built and tested on TEST with mock providers**. No real vendor account is connected yet.
Provider choice and thresholds are proposals: **to be confirmed by counsel**.

## 1. Provider-agnostic adapters

`supabase/functions/_shared/providers.ts` defines one interface per capability. The provider is chosen by
function secrets; if the chosen provider's keys are missing, the factory falls back to `mock`.

| Capability | Interface | Implementations |
| --- | --- | --- |
| KYB | `KybProvider`: `createApplicant`, `getStatus`, `parseWebhook` (HMAC check) | `MockKybProvider` (Sumsub-shaped payload, `x-payload-digest` HMAC-SHA256), `SumsubKybProvider` (signed REST calls `X-App-Access-Sig`, webhook digest SHA-1/256/512) |
| KYT | `KytProvider`: `screenAddress`, `screenTransaction` → risk score 0–100, level, result, categories | `MockKytProvider`, `ChainalysisKytProvider` (Address Screening), `EllipticKytProvider` (Lens, HMAC-signed) |

Selection secrets: `C2B_KYB_PROVIDER` = `mock` | `sumsub`; `C2B_KYT_PROVIDER` = `mock` | `chainalysis` | `elliptic`.
The database keeps its own provider setting in `c2b_provider_settings` (kind, provider, mode `mock|sandbox|live`), readable by staff.

### Mock rules (sandbox only)
- KYB: the back-office "Sandbox simulator" sends GREEN / RETRY / RED. It is a staff RPC (`c2b_admin_kyb_simulate`)
  that works only when the provider is `mock` **and** the Vault secret `c2b_environment` = `test`. PROD has no such secret.
- KYT (`c2b_private.c2b_mock_kyt`, same rules in TypeScript): address or tx reference containing `blocked|sanction`
  → score 95, severe, **blocked** (sanctions); `risky|review|mixer` → 62, high, **review** (mixer); otherwise 8, low, clear.

## 2. Where checks run

```mermaid
flowchart LR
  client[Client submits onboarding] -->|flag kyb_provider_checks| case[c2b_kyb_cases: provider case]
  vendor[KYB provider webhook] -->|HMAC + idempotency| hook[c2b-kyb-webhook]
  sim[TEST simulator buttons] --> rpc[c2b_admin_kyb_simulate]
  hook --> apply[c2b_kyb_apply_provider_event]
  rpc --> apply
  apply --> case
  case --> bo[Back office: Compliance checks]
  comp[Compliance officer decides company] --> case
  w[Wallet added] -->|flag kyt_screening| scr[c2b_screenings]
  m[Marketplace movement] -->|flag kyt_screening| scr
  r[Desk request → awaiting_confirmation] -->|flag kyt_screening| scr
  scr -->|review / blocked, not cleared| gate{Checker confirm blocked}
  cd[Compliance: clear / confirm block] --> gate
```

- **KYB**: when a company submits onboarding and `kyb_provider_checks` is on, a provider case is opened.
  The provider verdict (GREEN / RETRY / RED) is stored on the case and shown to staff. **The human compliance
  decision stays mandatory** (ADR 0006); the provider verdict is advisory. The case mirrors the compliance decision.
- **KYT**: screening runs automatically on wallet (beneficiary) insert, marketplace movement insert and when a desk
  request moves to `awaiting_confirmation`. If the latest screening is `review` or `blocked` and compliance has not
  recorded `cleared`, the checker cannot confirm: `mp_admin_confirm_movement`, `c2b_admin_confirm_execution` and
  `c2b_admin_review_beneficiary` raise "Screening flagged … compliance must record a screening decision first".
  Compliance decides with `c2b_admin_decide_screening` (note required); ops cannot decide.
- **Webhook** `c2b-kyb-webhook` (JWT off): authenticity = HMAC signature; bad signature → 401. Events are stored in
  `c2b_private.provider_events` keyed by (provider, event_id): a replay is acknowledged and ignored.
- **`c2b-compliance`** (JWT on, staff): `status`, `kyb_open`, `kyb_refresh`, `kyb_simulate`, `kyt_screen` through the
  edge adapters. The back office calls the SQL staff RPCs instead (the edge-to-edge hop failed from the browser).
  Real vendors are called from edge functions through the adapters.

### Automatic KYT triggers and real vendors (4 Dec 2026)
- Mock (default): the SQL triggers screen directly with the mock scorer, as before.
- Real vendor (`c2b_provider_settings` kind `kyt` = `chainalysis` or `elliptic`): the same triggers enqueue a job in
  `c2b_private.kyt_jobs` and wake the edge worker `c2b-kyt-worker` (pg_net, header `x-c2b-cron` from Vault). pg_cron also
  calls the worker every 2 minutes while jobs are open (retry; failed jobs are retried up to 5 times).
- The worker claims jobs (`c2b_kyt_jobs_claim`), screens through the adapter selected by `C2B_KYT_PROVIDER` + vendor keys,
  and stores the normalised result (`c2b_kyt_job_complete` → `c2b_screenings`). If the edge provider does not match the
  job's provider (key missing), the job is marked failed and nothing is invented.
- While a job is open or failed, `c2b_screening_blocks` is true for that subject, so the checker cannot confirm.
- Staff "Re-screen" follows the same rule (mock: local result; vendor: queued job, returns null).
- Back office → Compliance checks lists open / failed vendor jobs.
- To go live with a vendor, no code change: set the vendor key secrets and `C2B_KYT_PROVIDER` on the edge functions, and set
  `c2b_provider_settings` (`kyt`) to the same vendor. Vendor choice and thresholds: to be confirmed by counsel.

## 3. Back office
- New page **Compliance checks** (`/app/admin/compliance`): providers and switches, KYB provider cases with verdicts,
  KYT screening hits with result and compliance decision.
- Provider KYB card on the company page (simulator on TEST); screening panels on wallets/IBANs, marketplace movements
  and desk requests, with re-screen and compliance clear / confirm block.

## 4. Form protection and headers
- **CSP meta** (`vite-plugin-security-headers.js`) on every built HTML page, because GitHub Pages cannot send response
  headers. Inline JSON-LD is allowed by per-page sha256, so `script-src` has no `'unsafe-inline'`. `referrer` =
  `strict-origin-when-cross-origin`. `frame-ancestors` cannot be set via meta; real headers need a proxy/CDN in front
  (DNS decision by the owner). No CSP violations in the browser console on `/`, `/apply/`, `/app/login`, `/app/signup`, `/blog/`.
- **Captcha**: Cloudflare Turnstile on sign-up, sign-in, password reset and the public lead form. The widget renders
  only if `VITE_TURNSTILE_SITE_KEY` is set at build time. Server side: Supabase Auth verifies the token when Auth
  captcha is enabled; `cryp2bus-lead` verifies it with `TURNSTILE_SECRET_KEY` (skipped if unset).
  TEST uses Cloudflare's public "always passes" test keys.
- **Rate limit**: `cryp2bus-lead` calls `c2b_private.edge_rate_limit` per hashed IP before the honeypot:
  `C2B_LEAD_RATE_MAX` (default 5) per `C2B_LEAD_RATE_WINDOW_MIN` (default 10) → 429 `rate_limited`.
  TEST sets `C2B_LEAD_RATE_MAX=30` so repeated e2e runs are not blocked.

## 5. RLS review of new objects (TEST, 4 Dec 2026)
| Object | RLS | Access |
| --- | --- | --- |
| `public.c2b_provider_settings` | on, 1 SELECT policy `c2b_is_admin()` | staff read only; no write grants to API roles |
| `public.c2b_kyb_cases` | on, 1 SELECT policy `c2b_is_admin()` | staff read only; writes via definer functions |
| `public.c2b_screenings` | on, 1 SELECT policy `c2b_is_admin()` | staff read only; writes via definer functions |
| `c2b_private.provider_events` | on, no policies | service role / definer only |
| `c2b_private.edge_rate_hits` | on, no policies | service role / definer only |
| RPCs `c2b_admin_kyb_simulate`, `c2b_admin_kyb_open_case`, `c2b_admin_rescreen`, `c2b_admin_decide_screening`, `c2b_service_record_screening` | security definer, `search_path=''` | `authenticated` + staff role check inside (compliance/admin); anon revoked |
| `c2b_private.c2b_kyb_apply_provider_event`, `c2b_private.edge_rate_limit` | security definer | service role only |

`c2b_is_admin()` = member of `c2b_admins` and session `aal2`. E2E confirms a client reads zero rows from
`c2b_kyb_cases` and `c2b_screenings`, and ops (aal2) is refused by the KYB/screening actions.

## 6. What is needed to connect real vendors
| Item | Needed from | Secret / variable names |
| --- | --- | --- |
| Sumsub account (sandbox is free) with a KYB level | owner | `SUMSUB_APP_TOKEN`, `SUMSUB_SECRET_KEY`, `SUMSUB_WEBHOOK_SECRET`, optional `SUMSUB_KYB_LEVEL`; set `C2B_KYB_PROVIDER=sumsub` |
| Sumsub webhook URL | owner configures in Sumsub dashboard | `https://<project-ref>.supabase.co/functions/v1/c2b-kyb-webhook?provider=sumsub` |
| KYT vendor sandbox: Chainalysis **or** Elliptic (quote needed) | owner / client | Chainalysis: `CHAINALYSIS_API_KEY`; Elliptic: `ELLIPTIC_API_KEY`, `ELLIPTIC_API_SECRET`; set `C2B_KYT_PROVIDER` |
| Cloudflare Turnstile widget for cryp2bus.com (free) | owner | build var `VITE_TURNSTILE_SITE_KEY` (GitHub repo variable), function secret `TURNSTILE_SECRET_KEY`, Supabase Auth captcha secret |
| Contracting entity for providers; acceptable vendors and risk thresholds; whether provider copies of documents are needed | counsel | — |
