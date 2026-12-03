# Cryp2bus — Data model

Verified against production on 3 Dec 2026: 20 base tables (16 in `public`/`cryp2bus` with RLS enabled; 3 in
`c2b_private`, not exposed through the API), 54 functions (mostly `security definer`), 2 pg_cron jobs
(`c2b-cron` every 15 min, `c2b-retention` daily 03:15 UTC), 2 private storage buckets.

## 1. Existing model **[live]**

```mermaid
erDiagram
  AUTH_USERS ||--o| C2B_ADMINS : "staff"
  AUTH_USERS ||--o{ C2B_MEMBERS : "belongs to"
  C2B_COMPANIES ||--o{ C2B_MEMBERS : has
  C2B_COMPANIES ||--o{ C2B_INVITES : has
  C2B_COMPANIES ||--o{ C2B_DOCUMENTS : has
  C2B_COMPANIES ||--o{ C2B_BENEFICIARIES : has
  C2B_COMPANIES ||--o{ C2B_REQUESTS : has
  C2B_REQUESTS ||--o{ C2B_MESSAGES : discussed
  C2B_REQUESTS ||--o{ C2B_DISPUTES : disputed
  C2B_BENEFICIARIES ||--o{ C2B_REQUESTS : "paid to"
  C2B_COMPANIES ||--o{ C2B_AUDIT_LOG : "events"
  C2B_COMPANIES ||--o{ C2B_NOTIFICATIONS : "emails"
  C2B_FEE_SETTINGS ||--o{ C2B_FEE_CHANGES : "changed by"
  LEADS {
    uuid id PK
    text status "free text, default new"
    text company
    text country
    text email
    text phone
    text contact_channel
    text contact_handle
    text interest
    text monthly_volume
    text message
    jsonb raw
  }
  C2B_COMPANIES {
    uuid id PK
    uuid owner_id UK
    text legal_name
    text registration_number
    text country
    text status "draft submitted approved rejected"
  }
  C2B_MEMBERS {
    uuid company_id FK
    uuid user_id
    text role "admin trader viewer"
  }
  C2B_REQUESTS {
    uuid id PK
    text ref
    uuid company_id FK
    text kind
    text asset
    numeric amount
    text status "pending quoted accepted awaiting_confirmation executed rejected cancelled"
    uuid prepared_by
    uuid confirmed_by
    text tx_reference
    uuid beneficiary_id FK
  }
  C2B_BENEFICIARIES {
    uuid id PK
    text kind "wallet or iban"
    text status "pending approved rejected archived"
  }
  C2B_DOCUMENTS {
    uuid id PK
    text doc_type
    text storage_path
  }
  C2B_DISPUTES {
    uuid id PK
    text status "open resolution_proposed resolved withdrawn"
  }
  C2B_AUDIT_LOG {
    bigint id PK
    uuid actor_id
    text actor_role
    text action
    text entity
    jsonb details
  }
  C2B_NOTIFICATIONS {
    bigint id PK
    text template
    text status "queued sent logged failed"
  }
  C2B_RATES {
    text asset
    text fiat
    numeric price
  }
```

Also present: `c2b_admin_allowlist` (email to auto-grant staff), `c2b_private.rate_hits` (rate limiting),
`c2b_private.storage_purge`, `c2b_private.retention_runs`.

### Observations (facts)

- Staff are a single role (`c2b_admins`); there is no separation ops / compliance / admin **[gap]**.
- `cryp2bus.leads.status` has no CHECK constraint; no link between a lead and a company **[gap]**.
- No ledger: executed requests record `tx_reference`, but there are no balances or movement entries **[gap by design: manual model]**.
- KYB state is a single `c2b_companies.status`; no case object, no provider fields, no per-director/UBO records **[gap]**.
- Audit log is append-only by convention (no UPDATE/DELETE policies, writes through definer functions); no hash chain or DB-level immutability trigger verified **[gap]**.
- Request kinds, monetary precision and status transitions are enforced inside functions, not by a transition table.

## 2. Target model **[target]**

Principle: extend, don't rewrite. Keep the `c2b_` prefix and existing tables; add the objects below as
additive migrations. Names are proposals.

```mermaid
erDiagram
  LEADS ||--o| COMPANIES : "converted to"
  COMPANIES ||--o{ MEMBERS : has
  COMPANIES ||--o{ KYB_CASES : "verified by"
  KYB_CASES ||--o{ KYB_PARTIES : "directors UBOs"
  KYB_CASES ||--o{ DOCUMENTS : evidence
  KYB_CASES ||--o{ PROVIDER_EVENTS : "webhooks"
  COMPANIES ||--o{ ACCOUNTS : "client wallets IBANs"
  ACCOUNTS ||--o{ SCREENINGS : "KYT checks"
  COMPANIES ||--o{ REQUESTS : submits
  REQUESTS ||--o{ MOVEMENTS : "executed as"
  MOVEMENTS ||--o{ LEDGER_ENTRIES : "double entry [phase 3]"
  MOVEMENTS ||--o{ SCREENINGS : checked
  STAFF ||--o{ STAFF_ROLES : holds
  COMPANIES ||--o{ AUDIT_LOG : events
  COMPANIES ||--o{ NOTIFICATIONS : emails
  KYB_CASES {
    uuid id PK
    uuid company_id FK
    text status "draft submitted in_provider_review in_compliance_review approved rejected needs_info expired"
    text provider "sumsub"
    text provider_applicant_id
    text provider_verdict "green red retry"
    text risk_level "TBC by counsel"
    uuid decided_by
    timestamptz next_review_at
  }
  KYB_PARTIES {
    uuid id PK
    uuid case_id FK
    text role "director ubo signatory"
    text full_name
    numeric ownership_pct
    text provider_status
  }
  PROVIDER_EVENTS {
    text event_id PK "idempotency"
    text provider
    jsonb payload
    timestamptz received_at
    timestamptz processed_at
  }
  ACCOUNTS {
    uuid id PK
    uuid company_id FK
    text kind "wallet iban"
    text network
    text address_or_iban
    text status "pending approved rejected archived"
    text kyt_status "not_screened clear review blocked"
  }
  SCREENINGS {
    uuid id PK
    text subject_type "account movement"
    uuid subject_id
    text provider "chainalysis or elliptic"
    text result
    text external_ref
  }
  REQUESTS {
    uuid id PK
    text kind "buy sell withdraw deposit supplier_payment"
    text status "pending quoted accepted awaiting_confirmation executed rejected cancelled"
  }
  MOVEMENTS {
    uuid id PK
    uuid request_id FK
    text direction "in out"
    text asset
    numeric amount
    text tx_reference
    uuid prepared_by
    uuid confirmed_by
    text status "prepared confirmed voided"
  }
  LEDGER_ENTRIES {
    uuid id PK
    uuid movement_id FK
    text account_code
    numeric debit
    numeric credit
    text asset
  }
  STAFF_ROLES {
    uuid user_id
    text role "ops compliance admin"
  }
  AUDIT_LOG {
    bigint id PK
    text prev_hash
    text row_hash
  }
```

Mapping from current to target:

| Current | Target |
| --- | --- |
| `c2b_companies.status` | stays; `kyb_cases` becomes the working object, company status derived from the latest case |
| `c2b_admins` | `staff` + `staff_roles` (ops, compliance, admin); `c2b_admins` kept as a view for compatibility |
| `c2b_beneficiaries` | keep name; add `kyt_status`; later renamed `accounts` only if needed |
| `c2b_requests` execution columns | `movements` rows (one request may have several movements, e.g. partial or corrected) |
| `c2b_documents` | add `case_id`, `party_id`, `expires_at` |
| `leads.status` | CHECK constraint, `converted_company_id`, `assigned_to`, `status_changed_at` |
| `c2b_audit_log` | add hash chain and a trigger that rejects UPDATE/DELETE |

Ledger entries are **not** required for the manual model; they are listed as a possible Phase 3 item
once counsel and finance confirm whether the platform must keep client balances (**TBC by counsel**:
whether the operator holds client funds or only executes instructions).

## 3. State machines

### 3.1 Lead (proposed, to be enforced by constraint + function)

```mermaid
stateDiagram-v2
  [*] --> new
  new --> contacted: ops reaches out
  contacted --> invited: invitation to register sent
  contacted --> rejected: not a fit
  new --> rejected: spam or out of scope
  invited --> kyb: company submitted in cabinet
  invited --> rejected: no response / declined
  kyb --> active: KYB approved
  kyb --> rejected: KYB rejected
  active --> [*]
  rejected --> [*]
```

### 3.2 KYB case (target; today a company has draft / submitted / approved / rejected)

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> submitted: client submits (profile + documents)
  submitted --> in_provider_review: provider session created
  in_provider_review --> in_compliance_review: provider webhook (green or retry)
  in_provider_review --> needs_info: provider asks for more
  needs_info --> in_provider_review: client resubmits
  in_compliance_review --> approved: compliance officer
  in_compliance_review --> rejected: compliance officer (reason)
  in_compliance_review --> needs_info: more documents
  approved --> expired: periodic review due
  expired --> in_provider_review: re-verification
  rejected --> draft: client may reapply (policy TBC by counsel)
  approved --> [*]
```

### 3.3 Movement request (matches production check constraint)

```mermaid
stateDiagram-v2
  [*] --> pending: client creates
  pending --> quoted: staff sets rate and fee
  pending --> rejected: staff
  pending --> cancelled: client or retention
  quoted --> accepted: client accepts before expiry
  quoted --> cancelled: expired or client
  quoted --> rejected: staff
  accepted --> awaiting_confirmation: maker prepares execution
  accepted --> rejected: staff
  awaiting_confirmation --> executed: checker confirms (different person)
  awaiting_confirmation --> rejected: checker declines
  executed --> [*]
  rejected --> [*]
  cancelled --> [*]
```

Request kinds that do not need a quote (if any) may go `pending -> accepted`; confirm against
`c2b_request_mode` before encoding transitions.

### 3.4 Other (already in production)

Beneficiary: `pending -> approved | rejected`, `approved -> archived` (details immutable after review).
Dispute: `open -> resolution_proposed -> resolved`, `open -> withdrawn` (two different staff).
Fee change: `pending -> applied | rejected | withdrawn` (proposer differs from approver).
Notification: `queued -> sent | failed | logged`.

---

# Part II — Marketplace model and prototype mapping (v2, target)

Principle: additive migrations, `c2b_` prefix for shared objects and `mp_` for marketplace objects. Companies are referenced by `company_id`, never by e-mail.
Money: `numeric(38,18)` for crypto amounts, `numeric(18,2)` for fiat, rates `numeric(38,12)`; no floats.

## 4. Marketplace ER diagram

```mermaid
erDiagram
  C2B_COMPANIES ||--o{ MP_ORDERS : "sells"
  C2B_COMPANIES ||--o{ MP_OFFERS : "bids"
  MP_ORDERS ||--o{ MP_OFFERS : receives
  MP_OFFERS ||--o| MP_TRADES : "accepted as"
  MP_ORDERS ||--o{ MP_TRADES : fills
  MP_TRADES ||--o{ MP_TRADE_EVENTS : timeline
  MP_TRADES ||--o{ MP_MOVEMENTS : "crypto legs"
  MP_TRADES ||--o{ C2B_MESSAGES : chat
  MP_TRADES ||--o| MP_CASES : "disputed as"
  MP_CASES ||--o{ MP_CASE_EVIDENCE : has
  C2B_BENEFICIARIES ||--o{ MP_ORDERS : "payout account"
  C2B_BENEFICIARIES ||--o{ MP_OFFERS : "payout account"
  C2B_PAYMENT_CATEGORIES ||--o{ MP_ORDERS : tagged
  C2B_FEE_SETTINGS ||--o{ MP_TRADES : "snapshot of"
  C2B_FEE_SCHEDULES }o--|| C2B_COMPANIES : "override for"
  MP_ORDERS {
    uuid id PK
    text ref UK
    uuid seller_company_id FK
    text asset
    text network
    numeric amount
    numeric amount_remaining
    text fiat
    numeric rate
    uuid payout_account_id FK
    uuid category_id FK
    interval pay_window
    timestamptz expires_at
    text status "published matched cancelled expired"
  }
  MP_OFFERS {
    uuid id PK
    uuid order_id FK
    uuid buyer_company_id FK
    numeric amount
    numeric rate
    uuid payout_account_id FK
    timestamptz expires_at
    text status "pending accepted rejected expired withdrawn"
  }
  MP_TRADES {
    uuid id PK
    text ref UK "TRD-sequence"
    uuid order_id FK
    uuid offer_id FK
    uuid seller_company_id FK
    uuid buyer_company_id FK
    text asset
    numeric amount
    numeric rate
    numeric fiat_total
    numeric seller_fee_rate
    numeric buyer_fee_rate
    numeric seller_fee
    numeric buyer_fee
    numeric escrow_reserve
    numeric buyer_net_settlement
    jsonb seller_instructions "snapshot"
    jsonb buyer_instructions "snapshot"
    timestamptz pay_deadline
    text status "see state diagram"
    int version "optimistic lock"
  }
  MP_TRADE_EVENTS {
    bigint id PK
    uuid trade_id FK
    text from_status
    text to_status
    uuid actor_id
    text actor_role
    text note
    timestamptz at
  }
  MP_MOVEMENTS {
    uuid id PK
    uuid trade_id FK
    text purpose "escrow_in release refund"
    text asset
    numeric amount
    text address
    text tx_reference
    text kyt_status
    uuid prepared_by
    uuid confirmed_by
    text status "prepared confirmed voided"
  }
  MP_CASES {
    uuid id PK
    text ref UK
    uuid trade_id FK
    text category
    uuid opened_by
    uuid assigned_to
    text proposed_resolution
    uuid proposed_by
    uuid approved_by
    text status
  }
  MP_CASE_EVIDENCE {
    uuid id PK
    uuid case_id FK
    uuid author_id
    text note
    text storage_path
  }
  C2B_PAYMENT_CATEGORIES {
    uuid id PK
    text name
    bool active
  }
  C2B_FEE_SCHEDULES {
    uuid company_id FK
    numeric seller_rate
    numeric buyer_rate
    numeric min_seller_fee
    numeric min_buyer_fee
    bool active
  }
```

Additional objects: `c2b_countries` (code, name, region, `status` supported/restricted/coming_soon; restricted list follows counsel, sanctions and FATF call-for-action are kept);
`c2b_fee_schedule_changes` (audit, four-eyes like global fee changes); `support_tickets` (optional, small); `kyb_cases`, `kyb_parties`, `screenings`, `provider_events` as in Part I §2.

## 5. Mapping Base44 entities → Postgres

| Base44 entity | Target | Notes |
| --- | --- | --- |
| `User` (admin/user) | `auth.users` + `c2b_members` (client roles) + `c2b_admins`/`staff_roles` | No `role` string on the user; staff separate from clients |
| `BusinessApplication` | `c2b_companies` + `kyb_cases` + `kyb_parties` + `c2b_documents` | Directors/UBOs structured, documents in private storage, verdict from provider |
| `Beneficiary` | `c2b_beneficiaries` (extend: rails, min/max, categories, ownership docs, kyt_status) | Details immutable after review |
| `SellOrder` | `mp_orders` | Adds `amount_remaining` (partial fills later), expiry by pg_cron |
| `Offer` | `mp_offers` | Expiry enforced server-side |
| `Trade` | `mp_trades` + `mp_trade_events` + `mp_movements` | `timeline[]` array becomes event rows |
| `TradeMessage` | `c2b_messages` with `trade_id` (or `mp_messages`) | Realtime via Supabase Realtime |
| `ArbitrationCase` | `mp_cases` + `mp_case_evidence` (and existing `c2b_disputes` for desk) | Two-person resolution already in prod for disputes |
| `Transaction`, `Invoice` | `c2b_requests` (kind buy/sell/invoice) + quotes/movements | Staff-set quote, manual execution |
| `OtcRequest` | `cryp2bus.leads` / desk request | Lead pipeline statuses ADR 0009 |
| `FeeConfig`, `FeeSchedule`, `FeeAuditLog` | `c2b_fee_settings`, `c2b_fee_schedules`, `c2b_fee_changes` | Four-eyes and floors |
| `PaymentCategory` | `c2b_payment_categories` | |
| `Country` | `c2b_countries` | Feeds site/app geography |
| `Testimonial`, `PlatformStatistic` | dropped | |

## 6. State diagrams for the marketplace

### 6.1 Sell order
```mermaid
stateDiagram-v2
  [*] --> published: seller creates
  published --> matched: offer accepted and trade activated
  published --> cancelled: seller
  published --> expired: pg_cron after expires_at
  matched --> [*]
  cancelled --> [*]
  expired --> [*]
```

### 6.2 Offer
```mermaid
stateDiagram-v2
  [*] --> pending: buyer places
  pending --> accepted: seller accepts
  pending --> rejected: seller or another offer accepted
  pending --> withdrawn: buyer
  pending --> expired: pg_cron
  accepted --> [*]
  rejected --> [*]
  withdrawn --> [*]
  expired --> [*]
```

### 6.3 Trade
See ARCHITECTURE.md §12.1.

### 6.4 Arbitration case
```mermaid
stateDiagram-v2
  [*] --> open
  open --> assigned: officer takes the case
  assigned --> evidence_requested
  evidence_requested --> under_review: evidence added
  assigned --> under_review
  under_review --> decision_pending: resolution proposed
  decision_pending --> resolved: second approver approves
  decision_pending --> under_review: second approver rejects
  resolved --> closed: after trade movements confirmed
  closed --> [*]
```

### 6.5 Movement
```mermaid
stateDiagram-v2
  [*] --> prepared: maker with tx reference
  prepared --> confirmed: checker (different person)
  prepared --> voided: maker or checker with reason
  confirmed --> [*]
  voided --> [*]
```

### 6.6 KYB case
See Part I §3.2.

## 7. Invariants (tested)
1. `amount_remaining >= 0`; a published order can produce trades only up to `amount_remaining` (MVP: single full fill).
2. Fees are snapshotted; later rate changes never alter an existing trade.
3. `buyer_net_settlement = amount − buyer_fee`; `escrow_reserve = amount + seller_fee`; amounts use per-asset decimals.
4. A trade has at most one confirmed `escrow_in`, one `release` or `refund`.
5. `prepared_by <> confirmed_by`; neither belongs to a party company.
6. Terminal trade states are immutable; every transition has an event row and an audit row.
7. Parties of a trade are never the same company.
