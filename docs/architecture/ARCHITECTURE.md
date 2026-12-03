# Cryp2bus — Architecture

Status: Draft v2 (3 Dec 2026). v2 adds the prototype-driven target (sections 8–13). Facts marked **[live]** were verified against the
production Supabase project and the `main` branch of the repository on 3 Dec 2026. Items marked
**[target]** are proposed. Regulatory points are marked **TBC by counsel**; nothing here is a regulatory decision.

## 1. Purpose and principles

Cryp2bus (cryp2bus.com) is a B2B crypto exchange / OTC desk for corporate clients. The operator is
Teleport Financial Services s.r.o. (VASP, IČO 21369909), operating under a white-label agreement with
VS Digital Europe Ltd. The fee is "from 0.5%".

Design principles:

1. **Manual money movement.** The platform never moves funds by itself. A client submits a request, it becomes
   `pending`, a manager executes it outside the platform and marks it executed (maker-checker, two different staff).
2. **Buy, don't build, compliance.** KYC/KYB, sanctions screening and transaction monitoring (KYT) are provided by
   third-party vendors. We store the verdict and a reference, not the vendor's raw data.
3. **Cheap and simple.** Static SPA on GitHub Pages, one managed Postgres (Supabase, EU), edge functions, no servers.
4. **Rules live in the database.** Row level security, SQL functions and constraints enforce access and state changes;
   the UI is untrusted.
5. **Everything is auditable.** Every state change writes to an append-only audit log.

## 2. System context (C4 level 1)

```mermaid
flowchart LR
  client["Corporate client\n(owner / trader / viewer)"]
  prospect["Prospect\n(landing visitor)"]
  staff["Cryp2bus staff\n(ops, compliance, admin)"]
  sys(["Cryp2bus platform\ncryp2bus.com"])
  kyc["KYC/KYB provider\n(Sumsub - target)"]
  kyt["KYT / sanctions provider\n(Chainalysis or Elliptic - target)"]
  mail["Email delivery\n(Resend)"]
  inbound["Inbound mail forwarding\n(ImprovMX)"]
  market["Public market data\n(Kraken ticker, ECB rates)"]
  bank["Banks and custody\n(outside the platform)"]
  vasp["Operator Teleport Financial Services s.r.o.\nwhite-label: VS Digital Europe Ltd"]

  prospect -->|applies| sys
  client -->|cabinet /app| sys
  staff -->|back office /app| sys
  sys -->|verification sessions, webhooks| kyc
  sys -->|address / tx screening| kyt
  sys -->|transactional email| mail
  inbound -->|b2b@ mail to staff| staff
  market -->|reference rates| sys
  staff -->|executes transfers manually| bank
  vasp -. regulated operator .- sys
```

## 3. Containers (C4 level 2)

```mermaid
flowchart TB
  subgraph Browser
    spa["Web SPA\nVite + React + react-router\n(landing, blog, /app cabinet and back office)"]
  end
  subgraph GitHub
    repo["Repository cryp2bus/cryp2bus"]
    ci["GitHub Actions\ndeploy.yml, leads-keepalive.yml, content-factory.yml"]
    pages["GitHub Pages (static hosting)"]
  end
  subgraph Supabase["Supabase project kcctcxoqtairukyjxblm (eu-central-1, Frankfurt)"]
    auth["Auth\nemail + password, TOTP MFA"]
    pg[("Postgres\nschemas: public c2b_*, cryp2bus, c2b_private\nRLS + SQL functions + pg_cron")]
    store[("Storage (private)\nc2b-kyb, c2b-invoices")]
    fLead["Edge fn cryp2bus-lead\n(public intake, JWT off)"]
    fNotify["Edge fn c2b-notify\n(JWT on or x-c2b-cron)"]
    fCron["Edge fn c2b-cron\n(x-c2b-cron secret)"]
    fKyb["Edge fn c2b-kyb-webhook [target]"]
  end
  resend["Resend API / SMTP"]
  kyc["KYC/KYB provider [target]"]
  kyt["KYT provider [target]"]

  repo --> ci --> pages
  spa -. loaded from .-> pages
  spa -->|supabase-js, anon key + user JWT| auth
  spa -->|RPC / select under RLS| pg
  spa -->|signed URLs| store
  spa -->|POST application| fLead
  spa -->|trigger after action| fNotify
  fLead --> pg
  fLead --> fNotify
  fNotify --> pg
  fNotify --> resend
  fCron --> pg
  fCron -->|rates, queue drain, storage purge| store
  pg -->|pg_cron every 15 min| fCron
  kyc -->|signed webhook| fKyb --> pg
  spa -->|SDK token| kyc
  pg -->|screening call from edge fn| kyt
  auth -->|SMTP smtp.resend.com| resend
```

| Container | Technology | Responsibility | State |
| --- | --- | --- | --- |
| Web SPA | Vite, React, shadcn/ui, react-router | Landing, legal pages, blog (prerendered), cabinet, back office | live |
| Static hosting | GitHub Pages, SPA 404 fallback | Delivery from `main` only | live |
| Auth | Supabase Auth | Sign-up, password (min 12), TOTP MFA, SMTP via Resend | live |
| Database | Postgres 15+ with RLS | System of record; business rules in SQL functions | live |
| Storage | Supabase Storage, private buckets | KYB documents, invoices, signed URLs | live |
| `cryp2bus-lead` | Deno edge function (v9), JWT off | Validates landing application, inserts into `cryp2bus.leads`, queues ops email | live |
| `c2b-notify` | Deno edge function (v10), JWT on | Drains `c2b_notifications`, sends through Resend | live |
| `c2b-cron` | Deno edge function (v6) | Rates refresh, queue retry, storage purge | live |
| KYB webhook function | Deno edge function | Verifies vendor signature, updates KYB case | target |
| KYT screening | Edge function + vendor API | Screens beneficiary addresses and executed transfers | target |

## 4. Components (C4 level 3)

### 4.1 SPA (`src/`)

| Component | Path | Notes |
| --- | --- | --- |
| Public site | `src/pages/*.jsx` | Home, Exchange, OTC, Markets, Pricing, Security, About, FAQ, Apply, Legal, Blog |
| Lead client | `src/lib/submitLead.js`, `utm.js`, `metaPixel.js` | Posts to `cryp2bus-lead`, attaches UTM/click ids |
| Auth | `src/lib/AuthContext.jsx`, `src/pages/app/AuthPages.jsx` | Session, MFA enrolment and challenge, idle sign-out (15 min staff, 60 min clients) |
| Client cabinet | `src/pages/app/ClientPages.jsx`, `ClientMoney.jsx`, `TeamDeals.jsx` | Company/KYB, wallets and IBANs, requests, quotes, team, deal chat, disputes |
| Back office | `src/pages/app/AdminPages.jsx` | KYB review, beneficiary review, quote, execute, fee governance, disputes |
| Supabase client | `src/lib/c2b/supabase.js`, `config.js` | Public URL and anon key only |
| Demo | `src/pages/demo/*` (`/test`) | Static prototype, no backend |
| Blog / content | `content/`, `content-factory/`, `vite-plugin-*` | Owned by the content workstream; out of scope here |

### 4.2 Database modules

| Module | Objects |
| --- | --- |
| Identity and access | `c2b_admins`, `c2b_admin_allowlist`, `c2b_members`, `c2b_invites`, helper functions `c2b_is_admin`, `c2b_aal_ok`, `c2b_member_can` |
| Onboarding / KYB | `c2b_companies`, `c2b_documents`, `c2b_submit_company`, `c2b_admin_review_company` |
| Counterparties | `c2b_beneficiaries` (wallets and IBANs, review then lock) |
| Requests and execution | `c2b_requests`, quote functions, `c2b_admin_prepare_execution`, `c2b_admin_confirm_execution` |
| Governance | `c2b_fee_settings`, `c2b_fee_changes` (propose / decide by different admins) |
| Communication | `c2b_messages`, `c2b_disputes`, `c2b_notifications` |
| Reference data | `c2b_rates` |
| Compliance and privacy | `c2b_audit_log`, `c2b_export_company`, `c2b_request_erasure`, `c2b_private.c2b_retention_run` |
| Marketing intake | `cryp2bus.leads` (service role only) |

## 5. Deployment

```mermaid
flowchart LR
  dev["Developer / coding agent"] -->|PR| gh["GitHub repo"]
  gh -->|merge to main| act["Actions: npm ci, build"]
  act -->|artifact + 404.html| pages["GitHub Pages\ncryp2bus.com (GoDaddy DNS)"]
  dev -->|supabase CLI or Management API| sb["Supabase eu-central-1\nmigrations, edge functions, secrets"]
  user["Browser"] --> pages
  user --> sb
  sb --> rs["Resend (domain cryp2bus.com verified)"]
  mx["ImprovMX (inbound aliases)"] --> staff["Staff mailboxes"]
  hc["leads-keepalive.yml (daily GET)"] --> sb
```

- Frontend: only `main` deploys (Pages CI). Build variables `VITE_C2B_SUPABASE_URL`, `VITE_C2B_SUPABASE_KEY` are public values.
- Backend: migrations in `supabase/migrations/` (10 files), edge functions in `supabase/functions/`. Applied by hand today.
- Environments: **one** production project, no staging **[gap]**.
- DNS is managed by the project owner at GoDaddy; no automated DNS changes.

## 6. Data flow: lead to active client

```mermaid
flowchart LR
  A["Landing /apply"] --> B["cryp2bus-lead"]
  B --> C[("cryp2bus.leads\nstatus new")]
  B --> N["c2b_notifications lead.new"]
  N --> E["Email to ops (Resend)"]
  C --> D["Ops contacts the lead\nstatus contacted"]
  D --> F["Invitation to register\nstatus invited"]
  F --> G["Sign-up + MFA in /app"]
  G --> H["Company profile + documents\nc2b_companies draft"]
  H --> I["Submit\nstatus submitted / kyb"]
  I --> J["Provider KYB + screening [target]"]
  J --> K["Compliance review\napproved or rejected"]
  K -->|approved| L["Active client\nwallets, requests"]
  K -->|rejected| M["Lead rejected"]
```

Today steps from "contacted" onward are manual: the lead status is a free-text column, and there is no
automatic link from a lead to the company created at sign-up (**gap**, see ARCH_WORK W-05).

## 7. Sequence diagrams

### 7.1 Lead capture

```mermaid
sequenceDiagram
  actor V as Visitor
  participant S as SPA /apply
  participant L as cryp2bus-lead
  participant DB as Postgres
  participant N as c2b-notify
  participant R as Resend
  actor O as Ops
  V->>S: fills form, consents
  S->>L: POST text/plain JSON (origin allowlist)
  L->>L: validate, normalise, contact channel rules
  L->>DB: insert cryp2bus.leads (status new)
  L->>DB: insert c2b_notifications (ops, lead.new, reply_to)
  L->>N: call with x-c2b-cron
  N->>DB: read queued rows
  N->>R: send email
  R-->>O: new application (reply goes to applicant)
  N->>DB: mark sent
  L-->>S: {"result":"ok"}
```

A notify failure never fails the insert; `c2b-cron` retries queued rows every 15 minutes.

### 7.2 Onboarding and KYB with provider webhook (target)

```mermaid
sequenceDiagram
  actor C as Client owner
  participant S as SPA
  participant DB as Postgres (RLS + RPC)
  participant P as KYB provider
  participant W as c2b-kyb-webhook
  actor K as Compliance officer
  C->>S: sign up, enable MFA
  S->>DB: c2b_submit_company (profile, documents)
  DB-->>S: company status submitted, kyb_case created [target]
  S->>DB: request verification session
  DB->>P: create applicant / session (edge fn, server side)
  P-->>S: SDK token (hosted flow for directors and UBOs)
  C->>P: uploads ID, completes liveness
  P->>W: webhook applicant.reviewed (signed)
  W->>W: verify HMAC, idempotency by event id
  W->>DB: update kyb_case (provider_status, verdict ref)
  DB->>DB: audit_log entry, notify compliance
  K->>DB: reviews case, decision recorded
  DB-->>C: email: approved or more information needed
```

The provider verdict is an input; the approval decision remains a human compliance decision. Scope of
checks, risk scoring and re-verification frequency are **TBC by counsel**.

### 7.3 Deposit / withdrawal (manual, maker-checker)

```mermaid
sequenceDiagram
  actor C as Client trader
  participant DB as Postgres
  actor M as Manager (maker)
  actor A as Second staff member (checker)
  participant B as Bank / custody (outside)
  C->>DB: c2b_create_request (status pending)
  DB-->>M: notification
  M->>DB: c2b_admin_quote_request (rate, fee >= minimum)
  DB-->>C: status quoted
  C->>DB: c2b_accept_quote (before expiry), status accepted
  M->>DB: c2b_admin_prepare_execution (status awaiting_confirmation)
  M->>B: sends funds manually
  A->>DB: c2b_admin_confirm_execution (tx reference, must differ from maker)
  DB->>DB: status executed, audit log, email to client
  alt rejection at any step
    M->>DB: c2b_admin_reject_request (reason)
  end
```

Rules enforced in SQL today: preparer and confirmer are different staff, staff cannot act on a company they
belong to, fee never below the minimum, beneficiary must be approved and is immutable after review.

### 7.4 Notifications

```mermaid
sequenceDiagram
  participant F as SQL function / edge fn
  participant Q as c2b_notifications
  participant N as c2b-notify
  participant R as Resend
  participant CR as pg_cron c2b-cron (15 min)
  F->>Q: insert row (queued)
  F->>N: invoke (user JWT or x-c2b-cron)
  N->>Q: select queued (batch)
  alt C2B_EMAIL_MODE live
    N->>R: POST /emails
    N->>Q: sent or failed(error)
  else log mode
    N->>Q: logged
  end
  CR->>N: retry any queued rows
```

Message bodies of deal chat are never put into emails; retention for emails is 90 days.

---

# Part II — Target architecture for turning the client prototype (Base44) into the product (v2)

Inputs: the client's Base44 prototype (`PROTOTYPE_ANALYSIS.md`), our production state (sections 1–7), `GAP_ANALYSIS.md`.
Everything regulatory is marked **TBC by counsel**; nothing here is a regulatory decision.

## 8. Decision summary

| # | Decision | Why (cheap and easy first) |
| --- | --- | --- |
| 1 | **Stay on our stack** (React SPA, Supabase Postgres/RLS/Auth/Storage/Edge Functions/pg_cron, Resend). Base44 stays a design reference only. | Already in production with 155 tests; EU region; rules in the database; no new vendor; one codebase. See ADR 0012. |
| 2 | Build the prototype's **marketplace as a manual-settlement workflow**, behind a feature flag, off in PROD until counsel confirms the escrow model. | Fiat moves bank to bank; crypto leg is executed by staff with maker-checker; no custody code. ADR 0011, 0013. |
| 3 | **TEST = a second Supabase project + a separate static site**; PROD untouched until TEST is green. Local Supabase in CI for tests. | Cheapest sound isolation; same migrations in both. ADR 0014. |
| 4 | Money in `numeric`, fees in one SQL function, per-asset decimals. | Prototype uses JS floats and 2 decimals for BTC. ADR 0015. |
| 5 | All state changes only through `security definer` functions with row locks and a transition guard. | Prototype state machine is unguarded and non-atomic. ADR 0016. |
| 6 | KYB/KYC: Sumsub; KYT: Chainalysis or Elliptic by quote; invoice OCR: managed document-AI API behind an adapter. | Compliance is bought, never self-built. ADR 0006, 0017. |
| 7 | Staff roles ops / compliance / admin; client roles by user id, never by e-mail. ADR 0010, 0018. |

## 9. Target containers and boundaries

```mermaid
flowchart TB
  subgraph Browser
    spa["SPA (React)\npublic site + /app client cabinet + /app/admin back office"]
  end
  subgraph Supabase["Supabase project (PROD or TEST)"]
    auth["Auth (email+password, TOTP MFA)"]
    subgraph PG["Postgres (RLS on, no direct writes to state tables)"]
      core[("core: companies, members, kyb_cases, accounts, documents")]
      desk[("desk: requests, quotes, movements")]
      mp[("marketplace: mp_orders, mp_offers, mp_trades, mp_trade_events, mp_cases")]
      cfg[("config: fee_settings, fee_schedules, payment_categories, countries, rates")]
      aud[("audit_log (hash chain, append only), notifications outbox")]
    end
    fn["Edge Functions: lead intake, notify, cron, rates,\nkyb-webhook, screening, invoice-extract"]
    store[("Storage private: kyb, invoices, evidence")]
    cron["pg_cron: expiry of orders/offers/quotes, retry outbox, rates, retention"]
  end
  sumsub["Sumsub (KYC/KYB)"]
  kyt["Chainalysis / Elliptic (KYT)"]
  ocr["Invoice OCR (document-AI API)"]
  resend["Resend (e-mail)"]
  rates["Public market data (two sources)"]
  spa -->|supabase-js, RPC| PG
  spa --> auth
  spa --> store
  fn --> PG
  cron --> PG
  cron --> fn
  fn --> sumsub
  sumsub -->|signed webhook| fn
  fn --> kyt
  fn --> ocr
  fn --> resend
  fn --> rates
```

Boundary rule: the SPA calls **RPC functions** (`mp_place_offer`, `mp_activate_trade`, …) for every write to a state
table; tables have no INSERT/UPDATE grants for clients. This replaces the prototype's pattern of writing entities directly.

## 10. Environments TEST and PROD

```mermaid
flowchart LR
  subgraph Dev["Developer / coding agent"]
    local["Local: supabase CLI + docker\nunit + pgTAP + e2e"]
  end
  subgraph GH["GitHub (cryp2bus org)"]
    pr["Pull request\nlint, build, tests"]
    develop["branch develop"]
    main["branch main"]
  end
  subgraph TEST["TEST"]
    tsite["Static site (separate repo Pages, noindex, TEST banner)"]
    tsb["Supabase project cryp2bus-test (Frankfurt)\nsynthetic data, KYB sandbox, e-mail allowlist"]
  end
  subgraph PROD["PROD"]
    psite["cryp2bus.com (GitHub Pages)"]
    psb["Supabase project kcctcxoqtairukyjxblm (Frankfurt, Pro)"]
  end
  local --> pr --> develop
  develop -->|auto: migrations + functions + site| TEST
  develop -->|PR after UAT| main
  main -->|auto: site| psite
  main -->|manual workflow, owner approval: migrations + functions| psb
```

| Topic | TEST | PROD |
| --- | --- | --- |
| Supabase | new project `cryp2bus-test`, same region; a small recurring cost (confirm in the Supabase billing page) | existing project |
| Alternative considered | Supabase Branching (per-branch databases, billed by the hour): good for PR previews, not for a long-lived UAT | — |
| Site URL | no DNS needed at first: a second repository with its own GitHub Pages URL; later `test.cryp2bus.com` (CNAME at GoDaddy, **owner action**) | `cryp2bus.com` |
| Data | synthetic only; never copy production personal data | real |
| E-mail | `C2B_EMAIL_MODE=log` or Resend with a recipient allowlist | live |
| KYB/KYT/OCR | provider sandbox keys | production keys after contracts |
| Marketplace flag | on | **off** until counsel confirms |
| Migrations | applied automatically from `develop` | applied by a manual workflow after TEST is green |
| Secrets | separate per environment; names identical (see HANDOFF) | |

CI/CD (GitHub Actions): `ci.yml` on every PR (lint, unit, build, `supabase start` + pgTAP + e2e with Playwright against
the local stack); `deploy-test.yml` on push to `develop`; existing `deploy.yml` stays for `main`; `deploy-prod-backend.yml`
is `workflow_dispatch` with a protected environment (owner approves). The first migration of every release is dry-run on TEST.

## 11. Target sequence diagrams

### 11.1 Onboarding and KYB (provider-led)

```mermaid
sequenceDiagram
  participant C as Client owner
  participant S as SPA
  participant DB as Postgres
  participant F as Edge fn kyb
  participant P as Sumsub
  participant K as Compliance officer
  C->>S: sign up, confirm e-mail, enable MFA
  S->>DB: rpc create_company(profile)
  C->>S: start verification
  S->>F: request SDK token
  F->>P: create applicant (secret key)
  P-->>F: applicant id, token
  F->>DB: kyb_case(in_provider_review)
  F-->>S: token
  C->>P: complete company, directors, UBOs, documents in hosted flow
  P-->>F: signed webhook (idempotent by event id)
  F->>DB: store verdict and reference, kyb_case(in_compliance_review)
  K->>DB: rpc decide_kyb(approved or rejected, reason)
  DB->>DB: audit row, notification queued
  Note over K,DB: Approved company may use desk; marketplace also needs approved payment account
```

### 11.2 Marketplace trade lifecycle

```mermaid
sequenceDiagram
  participant Se as Seller company
  participant Bu as Buyer company
  participant DB as Postgres functions
  participant Ma as Staff maker (ops)
  participant Ch as Staff checker
  Se->>DB: mp_create_order(asset, amount, rate, account, deadline)
  Bu->>DB: mp_place_offer(order, amount, account)
  Se->>DB: mp_activate_trade(offer)
  Note over DB: row locks, KYB approved both, accounts approved, KYT clear, fees locked
  DB-->>Se: trade activated, instructions for crypto deposit to operator wallet
  Se->>Ma: sends crypto outside the platform
  Ma->>DB: mp_prepare_escrow_funded(tx ref)
  Ch->>DB: mp_confirm_escrow_funded
  DB-->>Bu: pay fiat to seller account within deadline
  Bu->>Bu: bank transfer (outside the platform)
  Bu->>DB: mp_report_payment(evidence)
  Se->>DB: mp_confirm_payment_received
  Ma->>DB: mp_prepare_release(buyer wallet, amount)
  Ch->>DB: mp_confirm_release(tx hash)
  DB-->>Se: completed
  DB-->>Bu: completed
```

### 11.3 Manual settlement with maker-checker (detail)

```mermaid
sequenceDiagram
  participant Ma as Maker
  participant DB as Postgres
  participant K as KYT adapter
  participant Ch as Checker (different person)
  Ma->>DB: prepare_movement(trade, direction, address, amount)
  DB->>K: screen address
  K-->>DB: clear / review / blocked
  alt blocked or review
    DB-->>Ma: cannot proceed, compliance decision required
  else clear
    Ma->>Ma: executes transfer in custody tool or bank
    Ma->>DB: attach tx reference
    Ch->>DB: confirm_movement
    DB->>DB: check checker != maker, not a party, amount matches
    DB->>DB: movement confirmed, trade advances, audit row, e-mail queued
  end
```

### 11.4 Arbitration

```mermaid
sequenceDiagram
  participant P as Party
  participant DB as Postgres
  participant O as Compliance officer (resolver)
  participant A as Second approver
  P->>DB: mp_open_dispute(trade, category, text)
  DB->>DB: trade frozen (disputed), case open
  O->>DB: assign, request_evidence
  P->>DB: add_evidence(note, file)
  O->>DB: propose_resolution(complete | cancel with refund | maintain)
  A->>DB: approve_resolution
  DB->>DB: approver != proposer, trade moves, movements prepared (still need maker-checker)
```

## 12. Cross-cutting design

### 12.1 Trade state machine (enforced in one function)

```mermaid
stateDiagram-v2
  [*] --> activated
  activated --> escrow_funded: staff confirm crypto received (maker-checker)
  activated --> expired: deadline without funding
  activated --> cancelled: parties or staff
  escrow_funded --> payment_reported: payer reports with evidence
  escrow_funded --> cancelled: refund prepared (maker-checker)
  payment_reported --> payment_confirmed: payee confirms or staff verify bank evidence
  payment_confirmed --> release_prepared: maker
  release_prepared --> completed: checker confirms tx hash
  activated --> disputed
  escrow_funded --> disputed
  payment_reported --> disputed
  payment_confirmed --> disputed
  disputed --> completed: resolution approved (two staff)
  disputed --> cancelled: resolution approved (two staff)
  completed --> [*]
  cancelled --> [*]
  expired --> [*]
```

Guards: only the payer may report payment; only the payee may confirm it; a staff member who belongs to either party cannot act;
maker ≠ checker; every transition inserts a row in `mp_trade_events` and `audit_log`; terminal states are immutable.
Prototype `escrow_released` maps to `release_prepared`/`completed`.

### 12.2 Fee engine
One SQL function `c2b_compute_fees(amount, asset, seller_rate, buyer_rate, min_seller, min_buyer)` returning `numeric`,
rounding half away from zero at **per-asset decimals** (fiat 2, USDT/USDC 6, BTC 8, ETH 18 with 8 shown). Rates resolve client schedule → global → default 0.5%.
Fees are snapshotted on the trade at activation (as in the prototype). The same function prices desk quotes. A TS copy in
the SPA is only a preview and is tested against the SQL function with the prototype's test vectors. Floors and four-eyes on rate changes already exist in production.

### 12.3 Market data
Reference only, never an execution price. EF `c2b-rates` (pg_cron every minute) reads two public sources (Kraken and Coinbase),
stores the median and a `stale` flag after 5 minutes in `c2b_rates`; the SPA reads the table. The prototype calls Coinbase from the function on every page view.

### 12.4 Invoice OCR
Adapter interface `extract(file) → {fields, confidence}`. First candidate: a managed invoice-extraction API with EU processing
(for example Mindee, Azure Document Intelligence prebuilt-invoice, AWS Textract AnalyzeExpense in eu-central-1; quote and DPA to compare).
Output is a suggestion; the client confirms every field; bank details of the beneficiary always go through account review and KYT.
Files remain in private storage; extraction runs server-side with a signed URL.

### 12.5 Security and RBAC
Details in `SECURITY.md`. Additions for the marketplace: RLS lets a company read only trades where it is a party (by company id, not e-mail);
staff roles ops/compliance/admin; no client INSERT/UPDATE on state tables; rate limiting on RPCs (`c2b_hit`); audit log hash chain and immutability trigger;
CSP and captcha on public forms; secrets only in Supabase/GitHub secrets.

### 12.6 Monitoring and backups
See `INTEGRATIONS.md` §4. Supabase Pro daily backups plus a weekly `pg_dump` to encrypted storage owned by the company; one restore drill on TEST before PROD launch;
alerts on queued notifications older than 30 minutes, failed webhooks, expired-but-unsettled trades, and cron job failures.

## 13. Risks and open points
1. Whether the operator may control the crypto leg of a marketplace trade (escrow): **TBC by counsel**; flag stays off in PROD.
2. Contracting entity for Sumsub and KYT (operator or white-label partner): **TBC**.
3. Real bank accounts and wallets for payment instructions: needed from the client/operator before UAT with real instructions.
4. Prototype entities without access rules suggest any existing Base44 data must not be migrated blindly; there are no real users in it.
5. Tax/travel-rule obligations for transfers: **TBC by counsel**.
