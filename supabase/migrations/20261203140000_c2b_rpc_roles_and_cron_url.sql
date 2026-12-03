-- ADR 0010/0018: existing back-office RPCs are restricted to matching staff roles.
-- All of them call c2b_private.c2b_require_admin(); it now looks up the calling function in
-- public.c2b_rpc_roles and requires one of the listed roles. Functions not in the table keep the
-- old rule (any staff member with MFA). Existing admins hold all three roles (Phase 2 backfill).
create table public.c2b_rpc_roles (
  fn text primary key check (fn ~ '^[a-z0-9_]+$'),
  roles text[] not null check (roles <@ array['ops', 'compliance', 'admin'] and cardinality(roles) >= 1),
  note text not null default ''
);
alter table public.c2b_rpc_roles enable row level security;
create policy c2b_rpc_roles_read on public.c2b_rpc_roles for select to authenticated using (public.c2b_is_admin());
insert into public.c2b_rpc_roles (fn, roles, note) values
  ('c2b_admin_quote_request', '{ops,admin}', 'Desk: send a quote'),
  ('c2b_admin_prepare_execution', '{ops,admin}', 'Desk: maker records the execution'),
  ('c2b_admin_confirm_execution', '{compliance,admin}', 'Desk: checker confirms or sends back'),
  ('c2b_admin_reject_request', '{ops,compliance,admin}', 'Desk: reject a request'),
  ('c2b_admin_open_invoice', '{ops,compliance,admin}', 'Desk: open an invoice file'),
  ('c2b_admin_review_company', '{compliance,admin}', 'KYB decision'),
  ('c2b_admin_open_document', '{compliance,admin}', 'KYB documents'),
  ('c2b_admin_review_beneficiary', '{compliance,admin}', 'Wallet / IBAN review'),
  ('c2b_admin_export_company', '{compliance,admin}', 'GDPR export'),
  ('c2b_admin_propose_resolution', '{compliance,admin}', 'Desk dispute: propose'),
  ('c2b_admin_decide_resolution', '{compliance,admin}', 'Desk dispute: second approver'),
  ('c2b_admin_propose_fees', '{admin}', 'Global fees: propose'),
  ('c2b_admin_decide_fees', '{admin}', 'Global fees: second admin');

create or replace function c2b_private.c2b_require_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_ctx text; v_fn text; v_roles text[];
begin
  if not public.c2b_is_admin() then
    raise exception 'Admin with second factor required' using errcode = '42501';
  end if;
  get diagnostics v_ctx = pg_context;
  -- line 1 is this function; the next "PL/pgSQL function public.c2b_admin_x(uuid) line 4 at ..." frame is the caller
  -- (there may be a "SQL statement" line in between).
  v_fn := substring(substr(v_ctx, strpos(v_ctx, E'\n') + 1) from 'PL/pgSQL function (?:[a-z0-9_]+\.)?([a-z0-9_]+)\(');
  select r.roles into v_roles from public.c2b_rpc_roles r where r.fn = v_fn;
  if v_roles is not null and not c2b_private.c2b_staff_has(v_roles) then
    raise exception 'This action needs the % role', array_to_string(v_roles, ' or ') using errcode = '42501';
  end if;
end $$;

-- Cron target URL from Vault (no project ref in code). On first run the current URL of the job is
-- copied into Vault, so PROD keeps calling PROD and TEST keeps calling TEST.
do $$
declare v_url text;
begin
  if not exists (select 1 from vault.secrets where name = 'c2b_functions_url') then
    select substring(command from $r$url := '([^']+)/c2b-cron'$r$) into v_url from cron.job where jobname = 'c2b-cron';
    if v_url is not null then perform vault.create_secret(v_url, 'c2b_functions_url', 'Base URL of this project''s edge functions'); end if;
  end if;
end $$;
select cron.unschedule('c2b-cron') where exists (select 1 from cron.job where jobname = 'c2b-cron');
select cron.schedule('c2b-cron', '*/15 * * * *', $$select net.http_post(
  url := (select decrypted_secret from vault.decrypted_secrets where name = 'c2b_functions_url') || '/c2b-cron',
  headers := jsonb_build_object('Content-Type', 'application/json',
    'x-c2b-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'c2b_cron_secret')),
  body := '{}'::jsonb, timeout_milliseconds := 20000)$$);

revoke all on all functions in schema c2b_private from public, anon, authenticated;
revoke insert, update, delete, truncate on public.c2b_rpc_roles from anon, authenticated;
grant select on public.c2b_rpc_roles to authenticated;
