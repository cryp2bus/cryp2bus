# Roadmap: from prototype to product, TEST first, then PROD

Estimates assume one coding agent plus the owner reviewing; calendar weeks from Mon 7 Dec 2026. They are planning estimates, not commitments.
No budget figures are included. Items needing the client, counsel or the owner are marked **[client]**, **[counsel]**, **[owner]**.

```mermaid
gantt
  title Cryp2bus product roadmap (estimate)
  dateFormat YYYY-MM-DD
  axisFormat %d %b
  section 0 Decisions
  Approve ADRs, counsel questions sent     :a0, 2026-12-07, 5d
  section 1 TEST foundation
  TEST Supabase project + test site + CI   :a1, 2026-12-07, 7d
  Migrations from prod, seeds, e2e harness :a2, after a1, 5d
  section 2 Fees, config, roles
  Fee engine in SQL + per-client schedules :b1, 2026-12-14, 7d
  Categories, countries, staff roles       :b2, after b1, 5d
  section 3 Marketplace core
  Orders, offers, activate trade           :c1, 2026-12-21, 10d
  Trade room, chat, evidence               :c2, after c1, 7d
  section 4 Settlement and arbitration
  Movements maker-checker, state machine   :d1, 2027-01-04, 10d
  Arbitration (assign, evidence, 2 approvers):d2, after d1, 7d
  section 5 Compliance providers
  Sumsub KYB sandbox + webhook             :e1, 2027-01-04, 10d
  KYT screening adapter                    :e2, after e1, 7d
  Invoice OCR adapter                      :e3, after e2, 5d
  section 6 Back office
  Trades, cases, leads, analytics screens  :f1, 2027-01-18, 14d
  section 7 Hardening
  CSP, captcha, rate limits, audit chain   :g1, 2027-02-01, 7d
  Backup restore drill, monitoring, load   :g2, after g1, 5d
  section 8 UAT and launch
  Client UAT on TEST                       :h1, 2027-02-15, 10d
  Counsel and provider sign-off            :h2, 2027-02-15, 10d
  PROD cutover (flag decision)             :milestone, h3, 2027-03-01, 1d
```

## Phases, milestones and acceptance criteria

### Phase 0 — Decisions (week 1)
- Output: ADR 0011–0019 approved or amended **[owner]**; counsel questions sent **[counsel]**; vendor quote requests sent.
- Acceptance: written answers or an agreed date for each; list of what is blocked until counsel answers.

### Phase 1 — TEST foundation (weeks 1–2)
- Create `cryp2bus-test` Supabase project and TEST site; CI (`ci.yml`, `deploy-test.yml`); apply all 10 existing migrations and functions to TEST; seed synthetic data; e2e harness (Playwright) against local stack.
- Acceptance: a PR runs lint, unit, pgTAP and e2e green; push to `develop` updates TEST in under 10 minutes; TEST shows a TEST banner and `noindex`; no production data present. **[owner]** approves project creation. DNS `test.cryp2bus.com` is optional and an **[owner]** action in GoDaddy.

### Phase 2 — Fees, configuration, roles (weeks 2–3)
- `c2b_compute_fees`, per-client schedules with four-eyes, payment categories, countries, staff roles ops/compliance/admin.
- Acceptance: the prototype's fee vectors pass; BTC fee on 0.5 BTC at 0.5% = 0.0025 BTC; schedule change needs two staff; roles block cross-role actions in tests.

### Phase 3 — Marketplace core (weeks 3–6)
- `mp_orders`, `mp_offers`, `mp_trades`, `mp_trade_events`, RPC functions, expiry jobs, trade room (summary, countdown, instructions, chat, evidence), notifications.
- Acceptance: two parallel accepts create exactly one trade; expired offers cannot be accepted; a party cannot trade with itself; only approved companies and accounts can trade; RLS test: a third company sees nothing.

### Phase 4 — Settlement and arbitration (weeks 5–8)
- Movements with maker-checker, the guarded trade state machine, disputes with assignment, evidence and two-person resolution, refund path.
- Acceptance: every transition covered by tests; maker ≠ checker enforced; payee cannot report payment; terminal states immutable; hash-chained audit rows for every transition; end-to-end happy path and dispute path on TEST.

### Phase 5 — Compliance providers (weeks 5–9)
- Sumsub applicant creation, SDK token, signed webhook with idempotency, `kyb_cases` states; KYT address screening at account approval and before a checker confirms; invoice OCR adapter.
- Needs: provider sandbox accounts **[owner]**, contracting entity **[counsel]**, quotes **[owner]**.
- Acceptance: sandbox applicant goes green/red and updates the case; a blocked screening disables the confirm button; OCR output requires client confirmation.

### Phase 6 — Back office (weeks 7–10)
- Screens: trades and movements, cases, KYB queue, leads section ("Заявки"), fee schedules, categories, countries, analytics from SQL views.
- Acceptance: ops can run a trade end to end without SQL; compliance can decide a KYB case; analytics match SQL.

### Phase 7 — Hardening (weeks 10–11)
- CSP, captcha on public forms, RPC rate limits, audit immutability, Supabase advisors clean, dependency audit, backup restore drill, monitoring alerts, load test of the RPCs, accessibility pass.
- Acceptance: no high advisors; restore drill documented; alert fires in a test; 100 parallel RPC calls without integrity errors.

### Phase 8 — UAT and PROD (weeks 11–13)
- Client UAT on TEST with a scripted scenario list; counsel sign-off on the flow; real payment instructions (bank accounts, wallets) **[client]**; delete QA admins; link the cabinet from the site; PROD migrations by manual workflow.
- Acceptance: client signs UAT; counsel decision recorded; PROD smoke test passes; marketplace flag set according to counsel's answer (otherwise desk-only launch).

## Dependencies
| Need | From | When |
| --- | --- | --- |
| Approval of ADRs and TEST project | owner | week 1 |
| Counsel answers (escrow model, entity for providers, checks, travel rule) | counsel | before Phase 4 ends; flag stays off without them |
| Vendor quotes and sandbox access (Sumsub, KYT, OCR) | owner | before Phase 5 |
| Real bank accounts and wallets for instructions | client / operator | before UAT |
| UAT participants and scenarios | client | Phase 8 |
| DNS for test.cryp2bus.com (optional) | owner in GoDaddy | any time |

## Already done on PROD (not repeated)
Auth + MFA, KYB form with private documents, desk requests with maker-checker, wallets/IBAN review, quotes and fees, invoices, history CSV, notifications (Resend live since 2 Dec 2026), team roles, disputes with two-staff resolution, reference rates, GDPR retention/export, lead intake with e-mail to the client and a daily CSV routine.

## Status on 4 Dec 2026 (ahead of the calendar plan)
The owner approved the architecture brief on 4 Dec 2026. Development continues on TEST only; PROD is untouched.

| Phase | Status | Where |
| --- | --- | --- |
| 0 Decisions | architecture brief approved by the client; counsel questions still open | DECISIONS.md |
| 1 TEST foundation | done (PRs #11, #17) | TEST_ENVIRONMENT.md |
| 2 Fees, config, roles | done (PR #12) | develop |
| 3 Marketplace core | done (PR #14) | develop, flag on TEST only |
| 4 Settlement and arbitration | done (PRs #15, #16, #17) | develop |
| 5 Compliance providers | **mock/sandbox done** (PR #18): provider-agnostic KYB/KYT adapters, signed KYB webhook, KYT gates on checker, Compliance checks page. Real Sumsub / Chainalysis / Elliptic need accounts and keys. Invoice OCR adapter not started | COMPLIANCE_PROVIDERS.md |
| 6 Back office | marketplace queue, disputes, compliance checks done; leads section "Заявки" and analytics open | — |
| 7 Hardening | CSP meta, Turnstile captcha, lead rate limit, RLS review of new tables done (PR #18); audit hash chain, restore drill, monitoring open | SECURITY.md |
| 8 UAT and PROD | acceptance e2e 12/12 on TEST (PRs #18, #19); client UAT and PROD release not started; checklist prepared, not opened | RELEASE_CHECKLIST_PROD.md |
