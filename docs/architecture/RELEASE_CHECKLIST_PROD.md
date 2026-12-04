# PROD release checklist — future PR `develop` → `main`

**Prepared 4 Dec 2026. Not opened. Do not open or merge without the owner's explicit OK.**
`main` = PROD (cryp2bus.com, Supabase `kcctcxoqtairukyjxblm`). This file is a plan, not a change.

## 0. What the release contains (`main` `779e3f0` → `develop`)
- Phases 2–4: fee engine and personal tariffs, staff roles, transition guards, marketplace core (flagged),
  marketplace screens, staff queue, two-person disputes with evidence and chat, Playwright e2e, TEST groundwork.
- Phase 5: KYB/KYT provider adapters (mock on TEST), signed KYB webhook, KYT screening gates, Compliance checks page,
  CSP meta, Turnstile captcha (renders only with a sitekey), lead-form rate limit.
- 7 new migrations, in order:
  1. `20261203100000_c2b_phase2_fees_roles_states`
  2. `20261203120000_mp_marketplace_core` (inserts `marketplace_enabled` = **false**)
  3. `20261203140000_c2b_rpc_roles_and_cron_url` (copies the current cron URL into Vault `c2b_functions_url`)
  4. `20261203150000_mp_cases_evidence_chat` (private bucket `mp-evidence`)
  5. `20261204100000_c2b_compliance_providers` (inserts `kyb_provider_checks`, `kyt_screening` = **false**)
  6. `20261204110000_c2b_compliance_record_screening`
  7. `20261204120000_c2b_kyb_mock_simulate` (simulator refuses unless Vault `c2b_environment` = `test`)
- Edge functions changed: `cryp2bus-lead` (rate limit, optional captcha), `c2b-notify` (env-driven origins). New:
  `c2b-kyb-webhook`, `c2b-compliance`, `_shared/providers.ts`.

## 1. Before opening the PR
- [ ] Owner approves the release scope and date.
- [ ] Counsel answers recorded, or the release is explicitly desk-only: escrow model, contracting entity for providers,
      travel rule, "from 0.5%" wording (**to be confirmed by counsel**).
- [ ] CI green on `develop`; TEST site built from the same `develop` SHA; TEST e2e 12/12 green on that SHA.
- [ ] Take a PROD schema snapshot / confirm the latest PROD backup before migrations.
- [ ] Remove `scripts/test-env/__pycache__/seed_demo_users.cpython-313.pyc` (committed bytecode, harmless, untidy) in a small PR to develop.
- [ ] Check that no file mentions the removed third-party research-institute brand and no personal names appear on public surfaces.

## 2. The PR
- [ ] Open PR `develop` → `main` with this checklist in the body. Merge only when CI is green and the owner approved.
- [ ] Merge with rebase (`gh pr merge --rebase`) so the noreply author is kept. No force-push.
- [ ] Pages deploy on `main` runs automatically. Blog, robots and sitemap are not part of this change; compare
      `robots.txt` and `sitemap.xml` before and after (Content agent owns them).

## 3. PROD database (manual, owner-approved, in order)
- [ ] Apply migrations 1–7 above in file order through the Management API or a manual workflow.
- [ ] Verify flags after migration: `marketplace_enabled`, `kyb_provider_checks`, `kyt_screening` all **false** in PROD.
      Turn them on only by an explicit owner decision (marketplace: only after counsel confirms the escrow model).
- [ ] Verify Vault: `c2b_functions_url` points to the PROD functions URL; **`c2b_environment` is absent** (keeps the KYB simulator off).
- [ ] `c2b_provider_settings`: `mock/mock`. Harmless while the flags are off; switch to a real vendor only with keys and counsel OK.
- [ ] Staff roles: every existing staff member has all three roles after the Phase 2 backfill; narrow roles if the owner wants.
- [ ] Run SQL tests `supabase/tests/*.sql` against a copy, and Supabase advisors on PROD (no new high findings).

## 4. PROD edge functions and secrets (owner approval for any secret change)
- [ ] Deploy `cryp2bus-lead` and `c2b-notify` from the release SHA. Optional `C2B_ALLOWED_ORIGINS` / `C2B_APP_URL` keep PROD behaviour when unset.
- [ ] Rate limit: leave `C2B_LEAD_RATE_MAX` unset (default 5 per 10 min) or set a value the owner chooses.
- [ ] Captcha on PROD is **off** until the owner creates a Cloudflare Turnstile widget for cryp2bus.com:
      build variable `VITE_TURNSTILE_SITE_KEY` (GitHub repo variable, passed in `deploy.yml`), function secret
      `TURNSTILE_SECRET_KEY`, and Supabase Auth captcha (provider Turnstile). **Order matters:** ship the sitekey in the
      build first, then enable Auth captcha; otherwise sign-in/sign-up on PROD fails with `captcha_failed`.
      Do not enable lead captcha (`TURNSTILE_SECRET_KEY`) before the lead form build has the sitekey.
- [ ] KYB/KYT vendor functions (`c2b-kyb-webhook`, `c2b-compliance`) can be deployed without vendor keys (they run mock);
      real keys only after accounts exist (see COMPLIANCE_PROVIDERS.md §6).

## 5. PROD smoke test after release
- [ ] Home, `/apply/`, `/app/login`, `/app/signup` load; no CSP violations in the browser console.
- [ ] Client login and MFA; staff login and MFA; a desk request: quote → accept → maker → checker.
- [ ] Lead form submits; lead notification e-mail queued and sent (Resend live).
- [ ] Marketplace hidden for clients while `marketplace_enabled` is off.
- [ ] No TEST banner on PROD.

## 6. Rollback
- Frontend: revert the merge commit on `main` by a PR (no force-push); Pages redeploys.
- Database: migrations are additive (new tables/functions, redefined checker functions). Keep the pre-release schema
  snapshot; restore from Supabase backup only with the owner's OK.
