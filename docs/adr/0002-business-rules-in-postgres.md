# ADR 0002: Business rules in Postgres (RLS + security definer functions)

- Status: Accepted (implemented)
- Context: The browser is untrusted; clients talk to the database through the public API.
- Decision: RLS on all tables; SELECT via policies; state-changing operations only through `security definer` functions with `search_path=''`; admin rights require MFA (aal2); every change is audited.
- Consequences: Rules cannot be bypassed by a modified UI; logic is tested in SQL; function count grows (54 today), so migrations and tests must be disciplined.
