-- Phase 4: back-office RPCs restricted to staff roles; cron URL from Vault.
create function pg_temp.as_user(p_id uuid) returns void language sql security definer as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2', 'email', (select email from auth.users where id = p_id))::text, true);
$$;
create function pg_temp.expect_error(p_sql text, p_state text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'FAIL: % raised % (%), expected %', p_sql, sqlstate, sqlerrm, p_state;
  end;
  raise exception 'FAIL: % did not raise (expected %)', p_sql, p_state;
end $$;
create function pg_temp.eq(p_got numeric, p_want numeric, p_label text) returns void language plpgsql as $$
begin if p_got is distinct from p_want then raise exception 'FAIL %: got %, want %', p_label, p_got, p_want; end if; end $$;
create function pg_temp.status(p_trade uuid) returns text language sql security definer as $$ select status from public.mp_trades where id = p_trade $$;
grant execute on all functions in schema pg_temp to authenticated, anon;


insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values
  ('c1000000-0000-0000-0000-00000000000a', 'p4-ops@example.test'),
  ('c2000000-0000-0000-0000-00000000000b', 'p4-comp1@example.test'),
  ('c3000000-0000-0000-0000-00000000000c', 'p4-comp2@example.test'),
  ('c4000000-0000-0000-0000-00000000000d', 'p4-seller@example.test'),
  ('c5000000-0000-0000-0000-00000000000e', 'p4-buyer@example.test'),
  ('c6000000-0000-0000-0000-00000000000f', 'p4-outsider@example.test')
) u(id, email);
insert into public.c2b_admins (user_id, email) values ('c1000000-0000-0000-0000-00000000000a', 'p4-ops@example.test'),
  ('c2000000-0000-0000-0000-00000000000b', 'p4-comp1@example.test'), ('c3000000-0000-0000-0000-00000000000c', 'p4-comp2@example.test');
delete from public.c2b_staff_roles where user_id = 'c1000000-0000-0000-0000-00000000000a' and role <> 'ops';
delete from public.c2b_staff_roles where user_id in ('c2000000-0000-0000-0000-00000000000b', 'c3000000-0000-0000-0000-00000000000c') and role <> 'compliance';
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('5e120000-0000-0000-0000-000000000001', 'P4 Seller GmbH', 'c4000000-0000-0000-0000-00000000000d', 'p4-seller@example.test', 'approved'),
  ('b0720000-0000-0000-0000-000000000002', 'P4 Buyer BV', 'c5000000-0000-0000-0000-00000000000e', 'p4-buyer@example.test', 'approved'),
  ('00720000-0000-0000-0000-000000000003', 'P4 Outsider SA', 'c6000000-0000-0000-0000-00000000000f', 'p4-outsider@example.test', 'approved');
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, is_own, network, address, iban, status) values
  ('5e12b000-0000-0000-0000-000000000001', '5e120000-0000-0000-0000-000000000001', 'c4000000-0000-0000-0000-00000000000d', 'iban', 'Seller EUR', 'P4 Seller GmbH', true, '', '', 'DE89370400440532013000', 'approved'),
  ('b072b000-0000-0000-0000-000000000002', 'b0720000-0000-0000-0000-000000000002', 'c5000000-0000-0000-0000-00000000000e', 'wallet', 'Buyer BTC', 'P4 Buyer BV', true, 'Bitcoin', 'bc1qp4buyertestwallet00000000000000000', '', 'approved');
insert into public.c2b_settlement_wallets (asset, network, address, label) values ('BTC', 'Bitcoin', 'bc1qoperatorsettlementwallet0000000000', 'Operator BTC')
on conflict do nothing;
update public.c2b_feature_flags set enabled = true where key = 'marketplace_enabled';
create function pg_temp.new_trade() returns uuid language plpgsql as $$
declare v_order uuid; v_offer uuid;
begin
  perform pg_temp.as_user('c4000000-0000-0000-0000-00000000000d');
  v_order := public.mp_create_order('BTC', 'Bitcoin', 0.2, 'EUR', 80000, '5e12b000-0000-0000-0000-000000000001', null, 24, 72, '');
  perform pg_temp.as_user('c5000000-0000-0000-0000-00000000000e');
  v_offer := public.mp_place_offer(v_order, 'b072b000-0000-0000-0000-000000000002', 24, '');
  perform pg_temp.as_user('c4000000-0000-0000-0000-00000000000d');
  return public.mp_activate_trade(v_offer);
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---------- 1. role-restricted desk RPCs ----------
set local role authenticated;
do $$ begin
  perform pg_temp.as_user('c1000000-0000-0000-0000-00000000000a'); -- ops
  perform pg_temp.expect_error($q$select public.c2b_admin_review_company(gen_random_uuid(), 'approve', null)$q$, '42501');
  perform pg_temp.expect_error($q$select public.c2b_admin_confirm_execution(gen_random_uuid(), true, null)$q$, '42501');
  perform pg_temp.expect_error($q$select public.c2b_admin_propose_fees(0.5, 1, 0.2, 15, 'test reason here')$q$, '42501');
  perform pg_temp.expect_error($q$select public.c2b_admin_quote_request(gen_random_uuid(), 80000, 1, 0.2, 15)$q$, 'P0001'); -- allowed, request not found
  perform pg_temp.as_user('c2000000-0000-0000-0000-00000000000b'); -- compliance
  perform pg_temp.expect_error($q$select public.c2b_admin_quote_request(gen_random_uuid(), 80000, 1, 0.2, 15)$q$, '42501');
  perform pg_temp.expect_error($q$select public.c2b_admin_review_company(gen_random_uuid(), 'approve', null)$q$, 'P0001');
  raise notice 'ok: desk RPC roles';
end $$;

reset role;

do $$ begin
  if (select count(*) from cron.job where jobname = 'c2b-cron' and command like '%c2b_functions_url%') <> 1 then raise exception 'FAIL: cron reads URL from vault'; end if;
  if exists (select 1 from cron.job where command like '%.supabase.co%') then raise exception 'FAIL: hardcoded project URL in cron'; end if;
  raise notice 'ok: cron URL configurable';
end $$;
