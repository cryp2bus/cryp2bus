-- Phase 2: fee engine vectors, personal tariffs (four-eyes), staff roles, transition guards.
-- Runs inside a rolled-back transaction (scripts/ci/run-sql-tests.sh). Failure = exception.

create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2',
                      'email', (select email from auth.users where id = p_id))::text, true);
$$;
create function pg_temp.expect_error(p_sql text, p_state text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'FAIL: % raised % (%), expected %', p_sql, sqlstate, sqlerrm, p_state;
  end;
  raise exception 'FAIL: % did not raise (expected %)', p_sql, p_state;
end $$;
create function pg_temp.eq(p_got numeric, p_want numeric, p_label text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'FAIL %: got %, want %', p_label, p_got, p_want; end if;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- ---------- fixtures ----------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values
  ('a0000000-0000-0000-0000-00000000000a', 'staff-a@example.test'),
  ('b0000000-0000-0000-0000-00000000000b', 'staff-b@example.test'),
  ('c0000000-0000-0000-0000-00000000000c', 'staff-compliance@example.test'),
  ('d0000000-0000-0000-0000-00000000000d', 'staff-ops@example.test'),
  ('e0000000-0000-0000-0000-00000000000e', 'client-x@example.test'),
  ('f0000000-0000-0000-0000-00000000000f', 'client-y@example.test')
) u(id, email);

insert into public.c2b_admins (user_id, email) values
  ('a0000000-0000-0000-0000-00000000000a', 'staff-a@example.test'),
  ('b0000000-0000-0000-0000-00000000000b', 'staff-b@example.test'),
  ('c0000000-0000-0000-0000-00000000000c', 'staff-compliance@example.test'),
  ('d0000000-0000-0000-0000-00000000000d', 'staff-ops@example.test');
-- default trigger gave all three roles; narrow two people
delete from public.c2b_staff_roles where user_id = 'c0000000-0000-0000-0000-00000000000c' and role <> 'compliance';
delete from public.c2b_staff_roles where user_id = 'd0000000-0000-0000-0000-00000000000d' and role <> 'ops';

insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status, country)
values ('11111111-1111-1111-1111-111111111111', 'Test Company X GmbH', 'e0000000-0000-0000-0000-00000000000e', 'client-x@example.test', 'approved', 'DE'),
       ('22222222-2222-2222-2222-222222222222', 'Test Company Y BV', 'f0000000-0000-0000-0000-00000000000f', 'client-y@example.test', 'approved', 'NL');

do $$
begin
  if (select count(*) from public.c2b_staff_roles where user_id = 'a0000000-0000-0000-0000-00000000000a') <> 3 then
    raise exception 'FAIL: new admin should get ops, compliance and admin by default';
  end if;
  if (select count(*) from public.c2b_members where user_id = 'e0000000-0000-0000-0000-00000000000e') <> 1 then
    raise exception 'FAIL: company owner should be a member';
  end if;
  raise notice 'ok: fixtures';
end $$;

-- ---------- 1. pure fee arithmetic vectors (ADR 0015) ----------
do $$
begin
  perform pg_temp.eq(c2b_private.c2b_fee_amount(0.5, 0.5, 8), 0.0025, 'BTC 0.5 at 0.5% (prototype gave 0.00)');
  perform pg_temp.eq(c2b_private.c2b_fee_amount(1.23456789, 0.5, 8), 0.00617284, 'BTC 1.23456789 at 0.5%');
  perform pg_temp.eq(c2b_private.c2b_fee_amount(0.00000001, 0.5, 8), 0.00000000, 'BTC dust at 0.5%');
  perform pg_temp.eq(c2b_private.c2b_fee_amount(0.000001, 0.5, 8), 0.00000001, 'half away from zero (0.000000005)');
  perform pg_temp.eq(c2b_private.c2b_fee_amount(2.5, 0.5, 18), 0.0125, 'ETH 2.5 at 0.5%');
  perform pg_temp.eq(c2b_private.c2b_fee_amount(100.000001, 0.5, 6), 0.500000, 'USDT 100.000001 at 0.5%');
  perform pg_temp.eq(c2b_private.c2b_fee_amount(1000, 0.5, 2), 5.00, 'EUR 1000 at 0.5%');
  perform pg_temp.eq(c2b_private.c2b_fee_amount(1.01, 0.5, 2), 0.01, 'EUR 1.01 at 0.5% = 0.00505 -> 0.01');
  perform pg_temp.eq(c2b_private.c2b_fee_amount(250000, 0.75, 2), 1875.00, 'EUR 250k at 0.75%');
  perform pg_temp.eq(c2b_private.c2b_asset_decimals('btc'), 8, 'BTC decimals');
  perform pg_temp.eq(c2b_private.c2b_asset_decimals('USDT'), 6, 'USDT decimals');
  perform pg_temp.expect_error($q$select c2b_private.c2b_asset_decimals('DOGE')$q$, '22023');
  raise notice 'ok: fee vectors';
end $$;

-- ---------- 2. engine through the RPC as a client ----------
select pg_temp.as_user('e0000000-0000-0000-0000-00000000000e');
set local role authenticated;
do $$
declare r record;
begin
  select * into r from public.c2b_compute_fees('11111111-1111-1111-1111-111111111111', 'BTC', 0.5, 'desk');
  perform pg_temp.eq(r.fee, 0.0025, 'rpc fee');
  perform pg_temp.eq(r.net_amount, 0.4975, 'rpc net');
  perform pg_temp.eq(r.gross_amount, 0.5025, 'rpc gross');
  perform pg_temp.eq(r.rate_pct, 0.5, 'rpc rate');
  if r.rate_source <> 'global' then raise exception 'FAIL: source %', r.rate_source; end if;
  -- another company's tariff is not visible
  perform pg_temp.expect_error($q$select * from public.c2b_compute_fees('22222222-2222-2222-2222-222222222222', 'BTC', 1, 'desk')$q$, '42501');
  -- too many decimals for the asset
  perform pg_temp.expect_error($q$select * from public.c2b_compute_fees('11111111-1111-1111-1111-111111111111', 'BTC', 0.123456789, 'desk')$q$, '22023');
  perform pg_temp.expect_error($q$select * from public.c2b_compute_fees('11111111-1111-1111-1111-111111111111', 'BTC', 0, 'desk')$q$, '22023');
  perform pg_temp.expect_error($q$select * from public.c2b_compute_fees('11111111-1111-1111-1111-111111111111', 'BTC', 1, 'maker')$q$, '22023');
  -- clients cannot touch tariffs or reference data
  perform pg_temp.expect_error($q$select public.c2b_admin_propose_fee_schedule('11111111-1111-1111-1111-111111111111', 0.5, null, null, true, 'self service')$q$, '42501');
  perform pg_temp.expect_error($q$insert into public.c2b_fee_schedules (company_id, desk_fee_pct) values ('11111111-1111-1111-1111-111111111111', 0)$q$, '42501');
  perform pg_temp.expect_error($q$update public.c2b_countries set status = 'supported' where code = 'KP'$q$, '42501');
  raise notice 'ok: client fee rpc';
end $$;
reset role;

-- anon has no access to the engine
set local role anon;
do $$
begin
  perform pg_temp.expect_error($q$select * from public.c2b_compute_fees(null, 'BTC', 1, 'desk')$q$, '42501');
  if (select count(*) from public.c2b_assets) < 8 then raise exception 'FAIL: anon should read assets'; end if;
  if (select status from public.c2b_countries where code = 'KP') <> 'restricted' then raise exception 'FAIL: KP should be restricted'; end if;
  raise notice 'ok: anon';
end $$;
reset role;

-- ---------- 3. personal tariff with four-eyes ----------
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');  -- ops only
set local role authenticated;
do $$ begin
  perform pg_temp.expect_error($q$select public.c2b_admin_propose_fee_schedule('11111111-1111-1111-1111-111111111111', 0.75, 0.6, 0.6, true, 'volume client')$q$, '42501');
  raise notice 'ok: ops cannot propose tariffs';
end $$;
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare v uuid;
begin
  perform pg_temp.expect_error($q$select public.c2b_admin_propose_fee_schedule('11111111-1111-1111-1111-111111111111', 0.4, null, null, true, 'below the floor')$q$, 'P0001');
  v := public.c2b_admin_propose_fee_schedule('11111111-1111-1111-1111-111111111111', 0.75, 0.6, null, true, 'Volume client, signed term sheet');
  perform set_config('c2b.test_change', v::text, true);
  perform pg_temp.expect_error(format('select public.c2b_admin_decide_fee_schedule(%L, true)', v), '42501');
  perform pg_temp.expect_error($q$select public.c2b_admin_propose_fee_schedule('11111111-1111-1111-1111-111111111111', 0.8, null, null, true, 'second pending')$q$, 'P0001');
  raise notice 'ok: proposer cannot approve own change';
end $$;
reset role;

select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$
declare r record;
begin
  perform public.c2b_admin_decide_fee_schedule(current_setting('c2b.test_change')::uuid, true);
  select * into r from public.c2b_compute_fees('11111111-1111-1111-1111-111111111111', 'EUR', 250000, 'desk');
  perform pg_temp.eq(r.fee, 1875.00, 'personal desk fee');
  if r.rate_source <> 'client_schedule' then raise exception 'FAIL: source %', r.rate_source; end if;
  select * into r from public.c2b_compute_fees('11111111-1111-1111-1111-111111111111', 'BTC', 2, 'seller');
  perform pg_temp.eq(r.fee, 0.012, 'personal seller fee');
  select * into r from public.c2b_compute_fees('11111111-1111-1111-1111-111111111111', 'BTC', 2, 'buyer');
  perform pg_temp.eq(r.rate_pct, 0.5, 'buyer falls back to global');
  select * into r from public.c2b_compute_fees('22222222-2222-2222-2222-222222222222', 'BTC', 2, 'desk');
  perform pg_temp.eq(r.rate_pct, 0.5, 'other company keeps global');
  raise notice 'ok: second admin applied the tariff';
end $$;
reset role;
do $$ begin
  if (select count(*) from public.c2b_audit_log where action in ('fee_schedule.proposed', 'fee_schedule.applied')) <> 2 then
    raise exception 'FAIL: tariff audit rows';
  end if;
  if not exists (select 1 from public.c2b_state_events where entity = 'fee_schedule_change' and to_status = 'applied') then
    raise exception 'FAIL: tariff state event';
  end if;
end $$;

-- floor raised later: personal rate below the new floor is lifted to the floor
update public.c2b_fee_settings set min_fee_pct = 0.8, default_fee_pct = 0.8 where id = 1;
select pg_temp.as_user('e0000000-0000-0000-0000-00000000000e');
set local role authenticated;
do $$
declare r record;
begin
  select * into r from public.c2b_compute_fees('11111111-1111-1111-1111-111111111111', 'EUR', 1000, 'desk');
  perform pg_temp.eq(r.rate_pct, 0.8, 'floor applies');
  if r.rate_source <> 'client_schedule+floor' then raise exception 'FAIL: source %', r.rate_source; end if;
  raise notice 'ok: floor';
end $$;
reset role;
update public.c2b_fee_settings set min_fee_pct = 0.5, default_fee_pct = 0.5 where id = 1;

-- ---------- 4. roles ----------
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
set local role authenticated;
do $$ begin
  perform pg_temp.expect_error($q$select public.c2b_admin_set_country_status('DE', 'restricted', 'ops should not do this')$q$, '42501');
  perform pg_temp.expect_error($q$select public.c2b_admin_grant_staff_role('client-y@example.test', 'ops')$q$, '42501');
  if public.c2b_my_staff_roles() <> array['ops'] then raise exception 'FAIL: ops roles %', public.c2b_my_staff_roles(); end if;
  raise notice 'ok: ops limits';
end $$;
reset role;

select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$ begin
  perform public.c2b_admin_set_country_status('AQ', 'coming_soon', 'No business presence, test only');
  perform pg_temp.expect_error($q$select public.c2b_admin_set_country_status('AQ', 'supported', 'no')$q$, 'P0001');
  perform pg_temp.expect_error($q$select public.c2b_admin_upsert_category('crypto_salary', 'Salaries', '', true, 1)$q$, '42501');
  raise notice 'ok: compliance manages countries, not categories';
end $$;
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$ begin
  perform pg_temp.expect_error($q$select public.c2b_admin_grant_staff_role('client-y@example.test', 'ops')$q$, '42501');
  perform pg_temp.expect_error($q$select public.c2b_admin_revoke_staff_role('a0000000-0000-0000-0000-00000000000a', 'admin')$q$, '42501');
  perform public.c2b_admin_upsert_category('payroll', 'Payroll', 'Salaries to contractors', true, 60);
  raise notice 'ok: admin';
end $$;
reset role;
do $$ begin
  -- staff cannot join a client company
  perform pg_temp.expect_error($q$insert into public.c2b_members (company_id, user_id, email, role) values ('11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000d', 'staff-ops@example.test', 'viewer')$q$, '42501');
  raise notice 'ok: staff not members';
end $$;

-- ---------- 5. state transitions ----------
insert into public.c2b_requests (id, company_id, created_by, kind, asset, fiat, amount, amount_unit, destination, ref)
values ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'e0000000-0000-0000-0000-00000000000e',
        'buy', 'BTC', 'EUR', 0.5, 'asset', 'bc1qexampleexampleexampleexample0000', 'REQ-TEST-1');
do $$
begin
  perform pg_temp.expect_error($q$update public.c2b_requests set status = 'executed' where id = '33333333-3333-3333-3333-333333333333'$q$, '23514');
  update public.c2b_requests set status = 'quoted' where id = '33333333-3333-3333-3333-333333333333';
  update public.c2b_requests set status = 'accepted' where id = '33333333-3333-3333-3333-333333333333';
  update public.c2b_requests set status = 'awaiting_confirmation' where id = '33333333-3333-3333-3333-333333333333';
  perform set_config('c2b.transition_note', 'confirmed by checker', true);
  update public.c2b_requests set status = 'executed' where id = '33333333-3333-3333-3333-333333333333';
  perform set_config('c2b.transition_note', '', true);
  -- terminal state is immutable
  perform pg_temp.expect_error($q$update public.c2b_requests set status = 'pending' where id = '33333333-3333-3333-3333-333333333333'$q$, '23514');
  perform pg_temp.expect_error($q$update public.c2b_requests set status = 'cancelled' where id = '33333333-3333-3333-3333-333333333333'$q$, '23514');
  if (select count(*) from public.c2b_state_events where entity_id = '33333333-3333-3333-3333-333333333333') <> 4 then
    raise exception 'FAIL: expected 4 events';
  end if;
  if (select note from public.c2b_state_events where entity_id = '33333333-3333-3333-3333-333333333333' and to_status = 'executed') <> 'confirmed by checker' then
    raise exception 'FAIL: note not recorded';
  end if;
  -- KYB: approved company cannot go back to draft
  perform pg_temp.expect_error($q$update public.c2b_companies set status = 'draft' where id = '11111111-1111-1111-1111-111111111111'$q$, '23514');
  raise notice 'ok: status guard';
end $$;

-- actor checks used by new RPCs
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
do $$ begin
  perform c2b_private.c2b_assert_transition('request', 'pending', 'quoted');
  perform pg_temp.expect_error($q$select c2b_private.c2b_assert_transition('request', 'quoted', 'accepted')$q$, '42501');
  perform pg_temp.expect_error($q$select c2b_private.c2b_assert_transition('request', 'awaiting_confirmation', 'executed')$q$, '42501');
  perform pg_temp.expect_error($q$select c2b_private.c2b_assert_transition('request', 'executed', 'pending')$q$, '23514');
end $$;
select pg_temp.as_user('e0000000-0000-0000-0000-00000000000e');
do $$ begin
  perform c2b_private.c2b_assert_transition('request', 'quoted', 'accepted');
  perform pg_temp.expect_error($q$select c2b_private.c2b_assert_transition('request', 'pending', 'quoted')$q$, '42501');
  raise notice 'ok: actor kinds';
end $$;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if c2b_private.c2b_actor_kinds() <> array['system'] then raise exception 'FAIL: system actor'; end if;
  raise notice 'ok: phase 2 all tests passed';
end $$;
