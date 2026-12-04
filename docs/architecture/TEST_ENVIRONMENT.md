# TEST environment

Created on 3 Dec 2026 (ADR 0014). TEST uses synthetic data only. No real funds move and no real e-mails are sent.

```mermaid
flowchart LR
  dev[branch develop<br/>cryp2bus/cryp2bus] -->|CI: lint, build, SQL tests, Deno check| ci[GitHub Actions]
  dev -->|polled every 10 min| tsite[cryp2bus/cryp2bus-test<br/>deploy-test.yml]
  tsite -->|GitHub Pages| turl[cryp2bus.github.io/cryp2bus-test<br/>noindex + TEST banner]
  turl --> tsb[(Supabase cryp2bus-test<br/>eu-central-1)]
  main[branch main] -->|deploy.yml| prod[cryp2bus.com]
  prod --> psb[(Supabase cryp2bus<br/>PROD)]
```

| Item | TEST | PROD |
| --- | --- | --- |
| Supabase project | `cryp2bus-test`, ref `qxymtmbdtlsuiuknpizl`, Frankfurt, smallest compute | `cryp2bus`, ref `kcctcxoqtairukyjxblm` |
| Site | https://cryp2bus.github.io/cryp2bus-test/ (repo `cryp2bus/cryp2bus-test`) | https://cryp2bus.com (repo `cryp2bus/cryp2bus`, `main`) |
| Source branch | `develop` | `main` |
| Build markers | `VITE_C2B_ENV=test`, `VITE_BASE=/cryp2bus-test/`, TEST banner, no Meta Pixel, `noindex,nofollow` on every page, robots `Disallow: /`, no CNAME, no sitemap | unchanged |
| E-mail | `C2B_EMAIL_MODE=log`, no `RESEND_API_KEY`; demo addresses use reserved `.test` domains; Auth e-mail confirmation is off (`mailer_autoconfirm`), so sign-up sends no confirmation e-mail | Resend live |
| Function secrets (names) | `C2B_EMAIL_MODE`, `C2B_CRON_SECRET`, `C2B_LEAD_NOTIFY_TO` (a `.test` address), `C2B_EMAIL_FROM`, `C2B_ENV=test`, `C2B_ALLOWED_ORIGINS`, `C2B_APP_URL` | as before |
| Cron | `c2b-cron` calls the TEST function URL; `c2b-retention` daily | as before |

## How changes flow
1. A feature branch opens a PR to `develop`. CI must be green before the merge.
2. After the merge, the TEST site rebuilds within about 10 minutes. A manual run of `deploy-test.yml` can build any branch or SHA.
3. Database migrations are applied to TEST through the Management API, in file order. They are never applied to PROD from `develop`.
4. PROD changes go `develop` → PR to `main` → owner approval → PROD migration and Pages deploy.

## Demo data
`scripts/test-env/seed.sh` creates the demo accounts through the TEST Auth admin API and then runs `supabase/seed/test_demo.sql`.
- Passwords are written only to a private file, never to the repository.
- The script refuses to run against the PROD ref, and the SQL refuses to run without `c2b.allow_demo_seed = yes`.

Seeded data:
- 4 staff accounts: two full admins for four-eyes, one ops and one compliance.
- 5 fictional companies covering every KYB status: approved, approved, submitted, draft and rejected.
- Team members, wallets and IBANs (approved and pending).
- One personal tariff.
- Desk requests in every status: pending, quoted, accepted, awaiting confirmation, executed, rejected and cancelled. Their state events are recorded.
- A deal chat, an open dispute, and three landing leads.

Staff sign in with TOTP MFA, so each tester enrols an authenticator app on first sign-in.

## Costs
One extra Supabase project on the existing Pro organisation, on the smallest compute. The exact monthly amount is shown in Supabase billing. GitHub Pages and Actions on public repositories are free.

## Cron target URL

The `c2b-cron` job reads the functions base URL from Vault (`c2b_functions_url`, e.g.
`https://<project-ref>.supabase.co/functions/v1`). Migration `20261203140000` copies the URL the job used before into
Vault if the secret is missing, so applying it on PROD keeps PROD calling PROD. For a brand-new project create the
Vault secret before (or right after) the migrations: `select vault.create_secret('<url>', 'c2b_functions_url');`

## End-to-end tests

`e2e/` holds a Playwright story (sign-up/login, desk request lifecycle, marketplace trade, dispute with two-person
decision). It runs from the TEST site repository after each TEST deploy (`e2e.yml`, secret `C2B_E2E_SERVICE_KEY`
there = TEST project secret key; never in this repository) or by hand, see `e2e/README.md`. Every run creates fresh
`e2e-<run>-*@example.test` users and "E2E … GmbH" companies on TEST; they are synthetic and can be deleted any time.

## Phase 5 on TEST (4 Dec 2026)
- Migrations `20261204100000`, `20261204110000`, `20261204120000` applied to TEST only.
- Flags on TEST (set by SQL): `marketplace_enabled`, `kyb_provider_checks`, `kyt_screening` = on. Migration defaults are off.
- Providers: `mock` / `mock` in `c2b_provider_settings`. Vault secret `c2b_environment` = `test` enables the KYB sandbox simulator.
- Function secrets added on TEST (names): `C2B_KYB_WEBHOOK_SECRET`, `TURNSTILE_SECRET_KEY` (Cloudflare test secret), `C2B_LEAD_RATE_MAX` (30).
- Supabase Auth captcha on TEST: enabled, provider Turnstile (test secret). API password sign-in needs a captcha token; e2e sends Cloudflare's dummy token.
- TEST site repo variable `VITE_TURNSTILE_SITE_KEY` = Cloudflare public test sitekey (always passes).
- E2E: `e2e/tests/acceptance.spec.js` — registration with captcha → KYB onboarding + provider GREEN + compliance approval → wallets KYT → desk request KYT →
  marketplace settlement with KYT on the release → dispute → role access (client, ops, compliance, admin) → lead form captcha; plus `lifecycle.spec.js`.
