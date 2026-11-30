# Cryp2bus cabinet backend (Supabase)

`migrations/` holds the SQL for the client cabinet and back office at `/app`.
All objects are prefixed `c2b_`. Access is enforced in Postgres:

- Row level security: a client sees only its own company, documents and requests.
- Admins are rows in `c2b_admins` and get rights only in an MFA (aal2) session.
- KYB files live in the private `c2b-kyb` bucket under `<company_id>/`; opened through short-lived signed URLs.
- Writes that change status go through SQL functions (`c2b_submit_company`, `c2b_create_request`,
  `c2b_admin_review_company`, `c2b_admin_prepare_execution`, `c2b_admin_confirm_execution`, ...).
  Executions need two different admins; nobody can act on a company they own.
- Every status change is written to the append-only `c2b_audit_log`.

Add an admin (after the person has signed up and confirmed the email):

```sql
insert into public.c2b_admins (user_id, email)
select id, email from auth.users where email = 'name@company.com';
```

The person is then asked to set up an authenticator app at the next sign-in.
