# Gap analysis: prototype vs. Cryp2bus production

Legend. **Exists in prod:** yes / partial / no (verified against the repo `main` and the Supabase project on 3 Dec 2026).
**Decision:** keep (our version stays), port (take the idea/UX, rebuild on our stack), rework (we have part, extend), build (new), drop.
**Effort:** S ≈ ≤2 days, M ≈ 3–7 days, L ≈ 1–3 weeks, for one engineer or coding agent, including tests (estimates, not commitments).
Where it lives: SPA = `src/` React app, DB = Postgres migration + functions, EF = Supabase edge function, 3P = third-party provider.

## 1. Public site and auth

| Prototype feature | In prod? | Decision | Where in target | Effort |
| --- | --- | --- | --- | --- |
| Marketing pages (home, exchange, OTC, markets, pricing, security, about, FAQ) | yes (own landing, legal, apply form) | keep ours | SPA | — |
| Markets ticker, hero calculator | partial (reference rates table exists) | port | SPA reads `c2b_rates` | S |
| Pricing page with fee 0.5% | partial ("from 0.5%") | keep ours | SPA | — |
| Register with e-mail OTP, login, reset | yes (Supabase Auth + Resend SMTP) | keep | Auth | — |
| MFA | yes (TOTP) | keep | Auth | — |
| Google login | no | drop for MVP (corporate users, MFA first) | — | — |
| Testimonials, demo statistics, live-activity demo | no | **drop** (no unverifiable social proof) | — | — |

## 2. Onboarding and compliance

| Prototype feature | In prod? | Decision | Where | Effort |
| --- | --- | --- | --- | --- |
| KYB form (company, address, directors, UBOs, documents) | partial (company form, private documents, review) | rework | `kyb_cases`, `kyb_parties` + 3P Sumsub | L |
| Admin KYB statuses + e-mail templates | yes (review, notifications) | rework | back office + `c2b-notify` templates | S |
| Provider verification, sanctions/PEP | no (and no logic in prototype) | build via 3P | EF `c2b-kyb-webhook` | M |
| Address/transaction screening (KYT) | no | build via 3P | EF adapter + `screenings` | M |
| Countries list (supported/restricted/coming soon) | partial (site geo copy) | port | `c2b_countries` config table, admin editor | S |
| Payment categories | no | port | `c2b_payment_categories` | S |

## 3. Desk (OTC) operations

| Prototype feature | In prod? | Decision | Where | Effort |
| --- | --- | --- | --- | --- |
| Buy / sell crypto with 30-second quote | yes, stronger: staff-set quote, expiry, accept, manual execution with maker-checker | keep ours; port the countdown UX | SPA | S |
| Client-side price/fee calculation | n/a | **drop** (server quotes only) | DB function | — |
| Pay supplier invoice | yes (invoice upload, request) | rework | add OCR suggestion step | M |
| Invoice OCR (`ExtractInvoiceData`) | no | port | EF `c2b-invoice-extract` + 3P OCR | M |
| OTC request form | yes (`/apply` lead, desk request) | keep | leads → companies | — |
| Transactions list/detail, orders, statements | partial (history + CSV) | rework | PDF statement via EF (later) | M |
| Wallet whitelist | yes in DB with approval (prototype is localStorage) | keep ours | DB | — |
| Payment accounts (bank accounts with ownership docs, rails, limits, categories) | partial (IBAN beneficiaries with review) | rework | extend `c2b_beneficiaries` | M |
| Documents, company profile, security settings | yes | keep | — | — |
| Support form | partial (messages on requests) | build minimal | `support_tickets` or shared mailbox | S |
| Dashboard KPIs | yes (overview) / prototype is fake | rework with real aggregates | DB views | S |

## 4. Marketplace and escrow (the main gap)

| Prototype feature | In prod? | Decision | Where | Effort |
| --- | --- | --- | --- | --- |
| Marketplace list of sell orders | no | build | `mp_orders`, SPA | M |
| Create/cancel sell order, expiry | no | build + expiry job | DB + pg_cron | M |
| Offers (place, withdraw, reject, expire) | no | build | `mp_offers` | M |
| Fee preview in dialog | no | port | DB function `c2b_compute_fees` | S |
| `ActivateTrade` | no | **rework**: atomic, locked, validated, KYB-gated | DB function `mp_activate_trade` | M |
| Trade room: summary, countdown, instructions, timeline, chat, evidence upload | partial (messages and disputes on requests) | port | `mp_trades`, `mp_trade_events`, existing messages | L |
| `report_payment` | no | rework: only payer; evidence required | DB function | S |
| Escrow release / complete / cancel | no | rework as **manual settlement with maker-checker**, guarded state machine | DB functions + back office | L |
| Fee engine (global, per-client, minimums, audit) | partial (global fee settings with 4-eyes; no per-client) | rework: port to SQL, numeric, per-asset precision, per-client schedule | DB | M |
| Arbitration (open, assign, evidence, resolution, second approver) | partial (disputes with two-staff resolution) | rework: add assign + evidence + link to trade | DB + back office | M |
| Admin: trades & escrow, arbitration, commission, categories | partial | build/port screens | SPA admin | M |

## 5. Platform

| Prototype feature | In prod? | Decision | Where | Effort |
| --- | --- | --- | --- | --- |
| Market data (Coinbase, 8 pairs) | partial (`c2b_rates`) | rework: two sources, median, staleness | EF `c2b-rates` + pg_cron | S |
| Admin analytics | no | build from SQL views | SPA admin | M |
| Roles (admin/user) | partial (staff, client roles) | rework: ops/compliance/admin | DB | M |
| Audit log | yes (`c2b_audit_log`) | extend with hash chain, immutability | DB | S |
| GDPR export/retention | yes | keep | — | — |
| Notifications | yes (outbox, Resend) | extend templates | EF | S |
| Test environment, CI migrations, e2e | no | build | see ARCHITECTURE §8 | M |
| Leads section in back office | no (leads table only) | build | SPA admin | S |

## 6. Summary

- Already covered or stronger in prod: auth, MFA, KYB shell, desk requests with maker-checker, wallets/IBAN review, documents, notifications, audit, GDPR, roles, 155 tests.
- Large new build: marketplace and escrow workflow (about 6–8 weeks of engineering including tests and back office).
- Integrations to buy: KYB/KYC (Sumsub), KYT (Chainalysis or Elliptic), invoice OCR.
- To drop: Google login, testimonials, demo statistics, client-side pricing, localStorage wallets.
- **Blocking question for counsel:** whether the marketplace "escrow" (platform controlling the crypto leg) is permitted under the operator's licence and the white-label agreement. Until answered, marketplace ships behind a feature flag, off in PROD. **To be confirmed by counsel.**
