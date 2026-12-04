# Cryp2bus — Security

Verified facts **[live]** vs proposals **[target]**. Legal and regulatory requirements (record keeping,
travel rule, reporting, outsourcing) are **TBC by counsel**.

## 1. Authentication

- Supabase Auth, email + password, minimum length 12, email confirmation required, sign-up open **[live]**.
- TOTP MFA enabled. Staff rights apply only in an `aal2` session; clients who enrolled MFA see data only in `aal2` **[live]**.
- JWT lifetime 1 h; idle sign-out 15 min (staff) and 60 min (clients) **[live]**.
- Auth emails go through Resend SMTP (custom SMTP configured) **[live]**.
- Captcha on Auth and lead form: **[TEST, 4 Dec 2026]** Cloudflare Turnstile (public test keys) on sign-in, sign-up, password reset and the lead form; Supabase Auth captcha enabled on TEST; `cryp2bus-lead` verifies the token server-side when `TURNSTILE_SECRET_KEY` is set. PROD: off until the owner creates a Turnstile widget (see RELEASE_CHECKLIST_PROD.md).
- Enforce MFA enrolment for all client owners before first request **[target]**.

## 2. Roles (RBAC)

| Role | Who | Rights | Status |
| --- | --- | --- | --- |
| Client admin (owner) | Company representative | Profile, KYB, wallets/IBANs, team, export | live (`c2b_members.role=admin`) |
| Client trader (member) | Company staff | Requests, accept quotes, messages, disputes | live (`trader`) |
| Client viewer | Company staff | Read only | live (`viewer`) |
| Ops manager | Cryp2bus | Leads, quotes, prepare execution (maker), marketplace movements (maker), messages | live (`c2b_staff_roles.role=ops`) |
| Compliance officer | Cryp2bus | KYB decisions, KYB documents, beneficiary review, confirm execution / movements (checker), dispute resolution | live (`compliance`) |
| Admin | Cryp2bus | Everything above, fees, staff roles, feature flags | live (`admin`) |

Segregation of duties **[live]**: execution needs two different staff; fee changes need proposer ≠ approver;
dispute resolutions need proposer ≠ approver; staff cannot act on a company they belong to; staff cannot be client members.
**[live, Phase 4]** each back-office function requires one of the roles listed in `public.c2b_rpc_roles`
(read-only table, visible to staff). `c2b_private.c2b_require_admin()` finds its caller in the PL/pgSQL call stack
and checks the role; marketplace functions call `c2b_require_staff(roles)` directly. Existing staff got all three
roles in the Phase 2 backfill, so narrowing a person = revoking roles with `c2b_admin_revoke_staff_role`.
Map: quote / prepare execution → ops or admin; confirm execution, KYB, KYB documents, beneficiaries, GDPR export,
desk and marketplace disputes → compliance or admin; reject request, open invoice → any role; global fees, flags → admin.

## 3. Row level security strategy

- RLS enabled on every table in `public` and `cryp2bus` (verified). `c2b_private` tables have no RLS but the schema is not exposed by the API; add RLS-deny anyway as defence in depth **[target]**.
- Pattern: **SELECT by policy, writes only through `security definer` functions** with `set search_path = ''`. Only 3 tables expose INSERT/UPDATE/DELETE policies (`c2b_companies`, `c2b_documents`); everything else is read-only to the API.
- Policies check membership (`c2b_has_company`), staff (`c2b_is_admin`) and MFA (`c2b_aal_ok`).
- `cryp2bus.leads`: RLS on, no policies: reachable only with the service role via `cryp2bus-lead`.
- Tests **[target]**: SQL-level tests (pgTAP or scripted) proving client A cannot read client B, viewer cannot write, non-MFA session sees nothing.

## 4. Audit trail

- `c2b_audit_log`: actor, role, action, entity, company, details; written by definer functions; readable by staff and the company **[live]**.
- Retention: audit entries 5 years (AML) by `c2b-retention` **[live]**; period **TBC by counsel**.
- **[target]** hash chain (`prev_hash`, `row_hash`) and a trigger blocking UPDATE/DELETE even for service role; periodic export of the chain head.
- **[target]** log staff reads of KYB documents (`c2b_admin_open_document` already audited; verify).

## 5. Secrets

- Public values only in the SPA: Supabase URL and anon key.
- Edge function secrets: `RESEND_API_KEY`, `C2B_EMAIL_MODE`, `C2B_EMAIL_FROM`, `C2B_LEAD_NOTIFY_TO`, `C2B_CRON_SECRET` (mirrored in Vault as `c2b_cron_secret`) **[live]**.
- GitHub: `VITE_LEADS_WEBHOOK_URL` secret; Supabase Management token held outside the repo.
- **[target]** provider keys (KYB, KYT) and webhook secrets as function secrets; rotation calendar; Resend key scoped to the domain; no secrets in logs; secret scanning on the repo.
- Changing secrets or DNS requires the owner's explicit approval.

## 6. CSP, headers and abuse protection

- GitHub Pages cannot set response headers. **[develop + TEST, 4 Dec 2026]** a build plugin adds `<meta http-equiv="Content-Security-Policy">` and `referrer` to every built page; inline JSON-LD allowed by sha256 hashes (no `'unsafe-inline'` for scripts); no CSP violations observed on the main pages. `frame-ancestors` needs real headers (proxy/CDN, DNS decision by the owner).
- **[target]** `<meta http-equiv="Content-Security-Policy">` as interim (restrict `script-src`, `connect-src` to self, Supabase, Meta pixel if kept, provider SDK); long-term option: Cloudflare in front for real headers (HSTS, frame-ancestors, X-Content-Type-Options) — requires a DNS decision by the owner.
- Lead intake: origin allowlist, input length limits, contact validation **[live]**. **[TEST, 4 Dec 2026]** per-IP rate limit in the database (`c2b_private.edge_rate_limit`, default 5 per 10 min → 429) and Turnstile captcha added.
- Per-user rate limits for invites, requests, beneficiaries, messages, disputes, exports **[live]**.
- Signed URLs for KYB/invoice files, short-lived; file types and sizes limited **[live]**.

## 7. Backups and recovery

- Supabase Pro daily backups; PITR is a paid add-on and not verified as enabled **[to confirm]**.
- **[target]** quarterly restore drill to a scratch project; weekly logical dump of `public` and `cryp2bus` to encrypted storage in the EU; documented RPO/RTO targets (proposal: RPO 24 h, RTO 8 h, to be agreed).
- Storage buckets are not covered by database backups: separate export **[target]**.

## 8. Data residency and privacy

- Database, auth and storage in `eu-central-1` (Frankfurt) **[live]**.
- Sub-processors to list in the privacy notice: Supabase, Resend (check region and DPA), GitHub (static assets only), ImprovMX, KYB/KYT vendors **[target]**; DPAs **TBC by counsel**.
- GDPR: company export, erasure request flow, retention schedule **[live]**. Erasure vs AML retention conflicts **TBC by counsel**.
- Leads contain personal data (name, phone, messenger handle): retention period for non-converted leads not defined **[gap]**.

## 9. Threat model summary

| Threat | Impact | Existing control | Gap / target |
| --- | --- | --- | --- |
| Account takeover of a client | Fraudulent withdrawal request | MFA, idle timeout, beneficiary review + lock, manual execution with two staff | Enforce MFA for all; withdrawal address cooling-off; notify on beneficiary change |
| Staff account takeover | Approve own fraud | aal2 only, two-person execution, allowlist | Role split; alerts on privileged actions; IP/device alerts |
| Insider collusion (two staff) | Fund diversion | Audit log, 4-eyes | Hash chain, periodic independent review, KYT on executed movements |
| Cross-tenant data leak | Confidentiality breach | RLS everywhere, definer functions | Automated RLS tests in CI |
| Malicious file upload | Malware to staff | Type/size limits, private bucket, signed URLs | AV scan on upload (provider or ClamAV function) |
| XSS / supply chain in SPA | Session theft | React escaping, static site | CSP, dependency audit and lockfile CI, Dependabot |
| Lead form spam / abuse | Noise, email bombing | Origin allowlist, validation | Captcha, rate limit, dedupe |
| Webhook spoofing | False KYB approval | **[TEST]** `c2b-kyb-webhook`: HMAC `x-payload-digest` check (bad signature 401), idempotency by (provider, event_id); provider verdict advisory, human decision required | timestamp window / replay window |
| Secret leakage | Full compromise | Secrets in Supabase/GitHub | Scanning, rotation, scoped keys |
| Email spoofing of the brand | Phishing | Resend domain verified, DMARC | Move DMARC to quarantine after monitoring (DNS change by owner) |
| Sanctioned counterparty | Regulatory breach | Manual review; **[TEST]** KYT screening (mock) on wallets, movements and desk execution holds the checker until compliance decides | real KYT vendor |
| Data loss | Business stop | Provider backups | Verified PITR, restore drill |
