# Client prototype (Base44) — analysis of the latest version

Source: source archive of the prototype received on 3 Dec 2026 (compared with the copy of 27 Nov 2026).
Screenshots were taken locally with a **mocked** Base44 SDK and demo data; they are kept outside this repository.

> Naming note: the prototype is a Base44 app (working title of the prototype, not a public brand). Leftovers named "EscrowX" inside the code (landing section
> `WhyEscrowXSection`, localStorage key `escrowx_whitelisted_wallets`, admin logo) are template residue, not a separate product.

## 1. What changed vs. the 27 Nov copy

Practically nothing functional. A file-by-file diff shows only:
- `package.json`: project name: prototype working title → `untitled`; `@base44/sdk` 0.8.63 → 0.8.64; `@base44/vite-plugin` 1.0.55 → 1.0.56.
- `package-lock.json` follows the above.
- The seven `function.jsonc` descriptors are absent from the new archive (the functions' `entry.ts` are identical).
- All 18 entities, 7 functions, shared fee engine and all pages are byte-identical.

Conclusion: the archive is the same application; the earlier analysis remains valid.

## 2. What the prototype is

One React 18 SPA (about 11,000 lines, about 50 route pages, shadcn/ui, TanStack Query, recharts) on top of Base44:
managed auth (email+OTP, Google, MFA policy), managed entity store (18 entities, per-entity RLS rules written as JSON),
7 serverless Deno functions (about 600 lines) and managed integrations (file upload, LLM data extraction, email).
It combines **three products** in one cabinet:

| # | Product | Core objects | Who acts |
| --- | --- | --- | --- |
| A | **Desk / OTC**: buy crypto, sell crypto, pay a supplier invoice from crypto, OTC request | `Transaction`, `Invoice`, `OtcRequest` | client creates, admin changes status |
| B | **B2B marketplace with escrow**: sell orders, offers, trades, trade room, arbitration | `SellOrder`, `Offer`, `Trade`, `TradeMessage`, `ArbitrationCase`, `Beneficiary` | client ↔ client, admin arbitrates |
| C | **Platform**: KYB, fees, categories, countries, content | `BusinessApplication`, `FeeConfig`, `FeeSchedule`, `FeeAuditLog`, `PaymentCategory`, `Country`, `Testimonial`, `PlatformStatistic` | admin |

Our production cabinet covers product A (as a staff-quoted request desk) and the platform part of C. **Product B has no equivalent.**

## 3. Routes and screens

Public (10): `/`, `/exchange`, `/invoice-payments`, `/otc`, `/markets`, `/how-it-works`, `/pricing`, `/security`, `/about`, `/faq`.
Auth (4+): `/login`, `/register` (OTP by email), `/forgot-password`, `/reset-password`, MFA pages, OAuth consent.
Onboarding (1): `/onboarding` — company, directors, UBOs, documents, purpose, expected volume → `BusinessApplication`.

Client app `/app/*` (19): dashboard, buy-crypto, sell-crypto, pay-invoice, transactions (+detail), orders, wallets,
beneficiaries ("Payment accounts"), documents, statements, support, company-profile, security, marketplace,
create-sell-order, my-orders, trades, trades/:id (trade room).

Admin `/admin/*` (13): dashboard, clients (KYB), transactions, payment accounts, trades & escrow, arbitration,
commission, categories, analytics, OTC requests, testimonials, countries, statistics.

## 4. Entities (18)

| Entity | Purpose | Key fields | RLS rule in prototype |
| --- | --- | --- | --- |
| `User` | Base44 user | `role` admin/user | built-in |
| `BusinessApplication` | KYB form | company, address, directors[], ubos[], documents[], purpose[], volume, `status` draft/submitted/under_review/additional_info_required/approved/rejected | **none defined** |
| `Beneficiary` | Verified payment (bank) account | holder, bank, IBAN, SWIFT, rails[], min/max, categories[], ownership_documents[], `status` pending/approved/rejected | owner or admin |
| `SellOrder` | Marketplace listing | asset, network, amount, rate, fiat, category, payment_account_id, deadline option, `status` published/matched/cancelled/expired | read: anyone; write: owner/admin |
| `Offer` | Buyer's offer | sell_order_id, buyer/seller email, amount, rate, payment_account_id, expires_at, `status` pending/accepted/rejected/expired/withdrawn | buyer, seller, admin |
| `Trade` | Activated deal | parties (emails), amounts, locked fees, escrow_reserve, buyer_net_settlement, deadline, instruction snapshots, timeline[], `status` activated/payment_reported/escrow_released/completed/cancelled/disputed | read: parties+admin; write: admin only |
| `TradeMessage` | Trade chat | body, kind message/evidence/system, attachments[] | participants, admin |
| `ArbitrationCase` | Dispute | category (9), evidence[], assigned_to, resolution (4), resolved_by, approved_by, `status` (8) | participants read, admin write |
| `Transaction` | Desk operation | type buy_crypto/sell_crypto/invoice_payment/otc, amounts, fee, market_rate, `status` quote_requested…completed/failed/rejected | **none defined** |
| `Invoice` | Supplier-invoice payment | invoice data, IBAN, service_fee, total_amount_due, `status` submitted…completed/rejected | **none defined** |
| `OtcRequest` | OTC lead | company, side, asset, size, `status` new/contacted/quoted/executed/closed | **none defined** |
| `FeeConfig` | Global fees | seller/buyer rate (0.005), minimums, settlement_asset USDT | read all, write admin |
| `FeeSchedule` | Per-client fee override | client_email, rates, minimums, active | client sees own; admin writes |
| `FeeAuditLog` | Fee change audit | scope, target, field, old/new, changed_by, reason | admin |
| `PaymentCategory` | Invoice/trade categories | name, active, order | read all, write admin |
| `Country` | Coverage list | code, region, `status` supported/restricted/coming_soon | **none defined** |
| `Testimonial`, `PlatformStatistic` | Marketing content with `verified`/`is_demo` flags | | **none defined** |

"None defined" means Base44's default access applies; whether it allows reads by any authenticated user must be confirmed
in the Base44 dashboard. Treat as exposed until proven otherwise.

## 5. Backend functions (7)

| Function | Logic | Notes |
| --- | --- | --- |
| `ActivateTrade` | Seller accepts an offer: checks offer pending, order published, caller is seller, both payment accounts `approved`; resolves fees (global + per-client schedule); creates `Trade` (`TRD-<base36 ms>`) with fee snapshot and bank-instruction snapshots; rejects all other pending offers; sets order `matched` | Not atomic, no lock, no offer-expiry check, no amount-vs-order check, no KYB check, no partial fills |
| `TradeAction` | `report_payment` (any participant), `open_dispute` (any participant, creates `ArbitrationCase`, trade → `disputed`), admin: `release_escrow`, `complete_trade`, `cancel_trade` | No state guard (can cancel after completed, complete without release); payee can "report payment"; single admin, no maker-checker; no money movement anywhere |
| `ArbitrationAction` | `add_evidence`, admin: `assign`, `request_evidence`, `set_resolution` (complete/cancel/request_evidence/maintain_escrow), `approve_resolution` (**second approver ≠ resolver**, then updates trade) | The one real maker-checker in the app; still no effect on funds |
| `SaveFeeConfig` | Admin saves global or per-client fee values, writes `FeeAuditLog` rows | Reason optional; no four-eyes; no floor |
| `UpdateApplicationStatus` | Admin sets KYB status and sends a fixed e-mail template | No provider checks, no risk rating, no audit row |
| `GetMarketData` | Public Coinbase Exchange `/products/{id}/stats` for 8 pairs, 24h change | Real data, unauthenticated, no caching, no staleness field per pair |
| `ExtractInvoiceData` | Base44 `Core.ExtractDataFromUploadedFile` with an 8-field JSON schema | LLM/OCR extraction, user must confirm fields |

## 6. Fee engine (`shared/feeEngine.ts`, 50 lines)

- Defaults 0.5% seller, 0.5% buyer (matches "from 0.5%"). Optional minimum fee per side.
- `sellerFee = max(amount × rate, min)`; `buyerFee` likewise; `escrowReserve = amount + sellerFee`;
  `buyerNetSettlement = amount − buyerFee`; `platformRevenue = sellerFee + buyerFee`. Rounded to 2 decimals using JS floats.
- Rates resolve as: active client schedule → global config → default.
- Deadline options 30m…48h or custom ISO. All fees are denominated in the traded asset (e.g. USDT), rounding to 2 decimals
  is wrong for BTC (needs 8 decimals) — **bug for non-stablecoin assets**.
- The desk screens (`BuyCrypto`, `SellCrypto`, `PayInvoice`, `HeroCalculator`) do **not** use the engine; they hardcode 0.005 in the browser.

## 7. Trade lifecycle in the prototype

```
SellOrder(published) --offer--> Offer(pending) --seller accepts--> Trade(activated) [escrow_reserve = number]
  Trade: activated -> payment_reported (anyone) -> escrow_released (admin) -> completed (admin)
                     \-> disputed (anyone) -> ArbitrationCase: open -> assigned -> evidence_requested -> decision_pending -> resolved
                     \-> cancelled (admin)
```
Nothing in the system receives, holds or sends funds, checks a bank statement or an on-chain transaction.

## 8. Real vs. mocked/fake

| Area | Reality |
| --- | --- |
| Auth, OTP, MFA, Google login | Real (Base44 managed) |
| Entities, chat (realtime subscribe), private file upload + signed URLs | Real (Base44 managed) |
| Fee configuration, schedules, audit log | Real |
| Market data (8 pairs) | Real, Coinbase public API |
| Invoice extraction | Real, Base44 integration (LLM/OCR) |
| Arbitration with second approver | Real logic, no effect on funds |
| **Escrow** | **Label only.** `escrow_reserve` is a number; no wallet, no custody, no on-chain or bank link |
| **Wallet whitelist** (`/app/wallets`) | **Fake:** stored in browser localStorage, never reaches a server |
| **Dashboard KPIs** | **Fake:** hardcoded "Demo" zeros (balance, holdings, volume) |
| **Landing "live activity"** | **Fake:** demo zeros marked "Demo · Awaiting live backend data" |
| **Liquidity board** (market) | **Fake:** order book from `Math.random()` |
| **Buy/Sell crypto** | **Client-side quote:** price and fee computed in the browser and saved as `Transaction`; no funding, no execution, statuses set manually by admin |
| **Support form** | **Fake:** `setTimeout`, nothing is sent |
| Testimonials, statistics | Demo content with flags |
| KYB | A form + admin status + e-mail; no provider, no sanctions/PEP screening, no KYT |
| Admin analytics | Aggregates in the browser over the last 500 rows |

## 9. Top findings

1. The prototype is three products in one; our production covers the desk and platform parts, not the marketplace.
2. Escrow is only a status and a number: no custody, no settlement verification.
3. Trust boundary is in the browser: clients write `Offer`, `SellOrder`, `Transaction`, `Invoice` directly with client-supplied emails, amounts, status.
4. Four entities that hold personal and business data have no access rules in the repo (`BusinessApplication`, `Invoice`, `Transaction`, `OtcRequest`).
5. Money is floating point; fees round to 2 decimals for every asset; trade references derive from the clock and can collide.
6. State machine is unguarded: the payee can report payment; admin can cancel a completed trade; release has no maker-checker.
7. `ActivateTrade` is a check-then-act sequence without a transaction: two parallel accepts can create two trades from one order; offer expiry and amount are not validated.
8. Identity is the e-mail string everywhere (participants, fee schedules, RLS); changing a mail or a typo breaks ownership.
9. Real, reusable value: the workflow design, fee model (global + per-client + audit), arbitration with two approvers, trade-room UX, invoice extraction idea.
10. No compliance backbone: no provider-based KYB/KYC, no sanctions/KYT, no generic audit log, no GDPR export/retention, no environments (no test/prod split), no migrations or tests in the repo.
