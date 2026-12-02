# Cryp2bus cabinet backend (Supabase)

Dedicated project `cryp2bus` (ref `kcctcxoqtairukyjxblm`, eu-central-1). Website leads go to the private
`cryp2bus.leads` table through the `cryp2bus-lead` edge function (JWT verification off, origin allowlist).
The site build reads `VITE_C2B_SUPABASE_URL` / `VITE_C2B_SUPABASE_KEY` (repo variables, public values)
and `VITE_LEADS_WEBHOOK_URL` (repo secret).

`migrations/` holds the SQL for the client cabinet and back office at `/app`.
All objects are prefixed `c2b_`. Access is enforced in Postgres:

- Row level security: a client sees only its own company, documents and requests.
- Admins are rows in `c2b_admins` and get rights only in an MFA (aal2) session.
- KYB files live in the private `c2b-kyb` bucket under `<company_id>/`; opened through short-lived signed URLs.
- Writes that change status go through SQL functions (`c2b_submit_company`, `c2b_create_request`,
  `c2b_admin_review_company`, `c2b_admin_prepare_execution`, `c2b_admin_confirm_execution`, ...).
  Executions need two different admins; nobody can act on a company they own.
- Every status change is written to the append-only `c2b_audit_log`.

Admins are granted automatically: when an email listed in `c2b_admin_allowlist` confirms its account,
a trigger adds it to `c2b_admins`. To add a future admin before they sign up:

```sql
insert into public.c2b_admin_allowlist (email) values ('name@company.com');
```

Or add an existing, confirmed user directly:

```sql
insert into public.c2b_admins (user_id, email)
select id, email from auth.users where email = 'name@company.com';
```

The person is then asked to set up an authenticator app at the next sign-in.

## Release 2: wallets/IBANs, quotes, fees, invoices, history, emails

- `c2b_beneficiaries`: client wallets and IBANs. Added via `c2b_add_beneficiary`, reviewed by an admin
  (`c2b_admin_review_beneficiary`, not their own company), locked after review: details can only be archived, never edited.
- Quotes: an admin sends rate, fee (not below the minimum) and spread with `c2b_admin_quote_request`;
  the client accepts with `c2b_accept_quote` before it expires. Execution is possible only after acceptance.
  Supplier payments to a bank account are entered in fiat: the supplier gets exactly that amount, the fee comes on top.
- Fees: `c2b_fee_settings` (minimum 0.5% by default). Changes are proposed by one admin and applied only after
  a different admin approves (`c2b_admin_propose_fees` / `c2b_admin_decide_fees`).
- Invoices for supplier payments: private bucket `c2b-invoices` (PDF/PNG/JPG, 10 MB), `<company_id>/` folders.
  Number and date are typed by the client; files are not sent to any extraction service.
- Status emails: SQL writes them to the `c2b_notifications` outbox; the `c2b-notify` edge function
  (`functions/c2b-notify`) processes the queue. Until all of the secrets below are set it only marks emails
  as `logged` and sends nothing:

  | Secret | Value |
  | --- | --- |
  | `C2B_EMAIL_MODE` | `live` (leave unset or `log` to only write the outbox) |
  | `RESEND_API_KEY` | Resend API key for the verified cryp2bus.com domain |
  | `C2B_EMAIL_FROM` | e.g. `Cryp2bus <b2b@cryp2bus.com>` |
  | `C2B_LEAD_NOTIFY_TO` | Comma-separated ops recipients for new landing applications (e.g. `ariel.kharan@gmail.com`) |

  Deploy: `supabase functions deploy c2b-notify` (JWT verification on). The cabinet calls it after each
  action. The `cryp2bus-lead` function also queues a `lead.new` row (audience `ops`, Reply-To = the
  applicant) after a successful insert and triggers the same function with the `x-c2b-cron` header so
  a missing user session never drops the email. `c2b-cron` drains any leftover queued rows every 15
  minutes. A notify failure is logged and never rolls back the lead.

## Release 3: team, deal messages and disputes, reference rates, GDPR, hardening

Migration `20261130170000_c2b_release3.sql`.

- Internal helpers live in the `c2b_private` schema (not exposed through the API). Per-user rate limits
  (`c2b_private.c2b_hit`) on invites, requests, beneficiaries, messages, disputes and exports.
- Team: `c2b_members` with roles `admin` (profile, KYB, wallets, team, export), `trader` (requests, quotes,
  messages, disputes) and `viewer` (read-only). Invites (`c2b_invite_member`, 7 days, bound to the invited email,
  max 25 members) queue an `invite` email in `c2b_notifications`; the invitee signs up with that email and
  accepts in the cabinet (`c2b_accept_invite`). One account belongs to one company; back-office admins cannot join.
- Deal messages: `c2b_messages` via `c2b_post_message` (client admin/trader or a back-office admin who is not a member).
  Email notifications never contain the message text.
- Disputes: `c2b_disputes`, one active per deal (accepted, awaiting confirmation, or executed within 90 days).
  One admin proposes the resolution, a different admin approves it (`c2b_admin_propose_resolution` /
  `c2b_admin_decide_resolution`). Corrections and refunds are executed manually.
- Reference rates: `c2b_rates`, refreshed every 15 minutes by the `c2b-cron` edge function from public market data
  (Kraken public ticker, mid of bid/ask; GBP/CHF via ECB reference rates). Indicative only.
- Retention (`pg_cron` job `c2b-retention`, daily 03:15 UTC, `c2b_private.c2b_retention_run`): pending requests and
  expired quotes are closed automatically; cancelled requests and abandoned draft companies are deleted after 180 days;
  executed/rejected deals, rejected companies and audit entries after 5 years (AML); emails after 90 days.
  Storage files are queued and removed by `c2b-cron`.
- GDPR: `c2b_export_company` (company admin, JSON), `c2b_admin_export_company` (audited) and
  `c2b_request_erasure` (notifies admins; handled manually within one month).
- `c2b-cron` (JWT verification off) requires the `x-c2b-cron` header: function secret `C2B_CRON_SECRET`,
  same value in Vault as `c2b_cron_secret` (used by the `c2b-cron` pg_cron job, every 15 minutes).
- `c2b-notify` requires a signed-in user, or the `x-c2b-cron` header, and only answers CORS for cryp2bus.com and local previews.
- The cabinet signs out after 15 minutes without activity in the back office and 60 minutes for clients.
