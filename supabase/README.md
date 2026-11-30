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
  | `C2B_EMAIL_MODE` | `live` |
  | `RESEND_API_KEY` | Resend API key for the verified cryp2bus.com domain |
  | `C2B_EMAIL_FROM` | e.g. `Cryp2bus <no-reply@cryp2bus.com>` |

  Deploy: `supabase functions deploy c2b-notify` (JWT verification on). The app calls it after each action.
