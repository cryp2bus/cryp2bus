-- Phase 5: KYB provider cases, KYT screenings, checker gates, compliance decisions, edge rate limit.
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
grant execute on all functions in schema pg_temp to authenticated, anon;

-- defaults: both switches exist and the column default is off (TEST may have switched them on)
do $$ begin
  if (select count(*) from public.c2b_feature_flags where key in ('kyb_provider_checks', 'kyt_screening')) <> 2 then
    raise exception 'FAIL: compliance provider switches missing';
  end if;
  if (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'c2b_feature_flags' and column_name = 'enabled') <> 'false' then
    raise exception 'FAIL: feature flags must default to off';
  end if;
end $$;
update public.c2b_feature_flags set enabled = false where key in ('kyb_provider_checks', 'kyt_screening');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values
  ('d1000000-0000-0000-0000-00000000000a', 'p5-ops@example.test'),
  ('d2000000-0000-0000-0000-00000000000b', 'p5-comp1@example.test'),
  ('d3000000-0000-0000-0000-00000000000c', 'p5-comp2@example.test'),
  ('d4000000-0000-0000-0000-00000000000d', 'p5-client@example.test')
) u(id, email);
insert into public.c2b_admins (user_id, email) values ('d1000000-0000-0000-0000-00000000000a', 'p5-ops@example.test'),
  ('d2000000-0000-0000-0000-00000000000b', 'p5-comp1@example.test'), ('d3000000-0000-0000-0000-00000000000c', 'p5-comp2@example.test');
delete from public.c2b_staff_roles where user_id = 'd1000000-0000-0000-0000-00000000000a' and role <> 'ops';
delete from public.c2b_staff_roles where user_id in ('d2000000-0000-0000-0000-00000000000b', 'd3000000-0000-0000-0000-00000000000c') and role <> 'compliance';

-- switch off: submitting does not open a provider case
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('d4120000-0000-0000-0000-000000000001', 'P5 Client GmbH', 'd4000000-0000-0000-0000-00000000000d', 'p5-client@example.test', 'draft');
update public.c2b_companies set status = 'submitted' where id = 'd4120000-0000-0000-0000-000000000001';
do $$ begin
  if exists (select 1 from public.c2b_kyb_cases where company_id = 'd4120000-0000-0000-0000-000000000001') then
    raise exception 'FAIL: case opened while switch off';
  end if;
end $$;

update public.c2b_feature_flags set enabled = true where key in ('kyb_provider_checks', 'kyt_screening');

-- staff opens a case by hand for the already submitted company; idempotent
set local role authenticated;
select pg_temp.as_user('d2000000-0000-0000-0000-00000000000b');
select public.c2b_admin_kyb_open_case('d4120000-0000-0000-0000-000000000001');
select public.c2b_admin_kyb_open_case('d4120000-0000-0000-0000-000000000001');
reset role;
do $$ declare n int; v_app text; begin
  select count(*) into n from public.c2b_kyb_cases where company_id = 'd4120000-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'FAIL: expected 1 kyb case, got %', n; end if;
  select applicant_id into v_app from public.c2b_kyb_cases where company_id = 'd4120000-0000-0000-0000-000000000001';
  -- provider webhook: completed GREEN, twice with the same event id
  if c2b_private.c2b_kyb_apply_provider_event('mock', 'evt-1', v_app, 'completed', 'green') <> 'applied' then raise exception 'FAIL: event not applied'; end if;
  if c2b_private.c2b_kyb_apply_provider_event('mock', 'evt-1', v_app, 'completed', 'red') <> 'duplicate' then raise exception 'FAIL: duplicate not detected'; end if;
  if (select provider_verdict from public.c2b_kyb_cases where applicant_id = v_app) <> 'green' then raise exception 'FAIL: verdict changed by duplicate'; end if;
  if c2b_private.c2b_kyb_apply_provider_event('mock', 'evt-2', 'nope', 'completed', 'red') <> 'unknown_applicant' then raise exception 'FAIL: unknown applicant'; end if;
end $$;

-- ops cannot open provider cases or decide screenings
set local role authenticated;
select pg_temp.as_user('d1000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($q$select public.c2b_admin_kyb_open_case('d4120000-0000-0000-0000-000000000001')$q$, '42501');
reset role;

-- client cannot read provider cases or screenings (RLS: staff only)
set local role authenticated;
select pg_temp.as_user('d4000000-0000-0000-0000-00000000000d');
do $$ begin
  if exists (select 1 from public.c2b_kyb_cases) or exists (select 1 from public.c2b_screenings) then
    raise exception 'FAIL: client sees provider data';
  end if;
end $$;
reset role;

-- compliance decides the company; the case mirrors the decision
set local role authenticated;
select pg_temp.as_user('d2000000-0000-0000-0000-00000000000b');
select public.c2b_admin_review_company('d4120000-0000-0000-0000-000000000001', 'approved', null);
reset role;
do $$ begin
  if (select status || '/' || decision from public.c2b_kyb_cases where company_id = 'd4120000-0000-0000-0000-000000000001') <> 'decided/approved' then
    raise exception 'FAIL: case did not mirror company approval';
  end if;
end $$;

-- KYT: a wallet with a "risky" address is screened on insert; approval is held until compliance clears it
insert into public.c2b_beneficiaries (id, company_id, created_by, kind, label, holder_name, is_own, network, address, iban, status) values
  ('d412b000-0000-0000-0000-000000000001', 'd4120000-0000-0000-0000-000000000001', 'd4000000-0000-0000-0000-00000000000d', 'wallet', 'Risky BTC', 'P5 Client GmbH', true, 'Bitcoin', 'bc1qrisky0wallet0for0screening0test000000', '', 'pending'),
  ('d412b000-0000-0000-0000-000000000002', 'd4120000-0000-0000-0000-000000000001', 'd4000000-0000-0000-0000-00000000000d', 'wallet', 'Clean BTC', 'P5 Client GmbH', true, 'Bitcoin', 'bc1qclean0wallet0for0screening0test000000', '', 'pending');
do $$ begin
  if (select result from public.c2b_screenings where subject_id = 'd412b000-0000-0000-0000-000000000001') <> 'review' then raise exception 'FAIL: risky wallet not review'; end if;
  if (select result from public.c2b_screenings where subject_id = 'd412b000-0000-0000-0000-000000000002') <> 'clear' then raise exception 'FAIL: clean wallet not clear'; end if;
end $$;
set local role authenticated;
select pg_temp.as_user('d2000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($q$select public.c2b_admin_review_beneficiary('d412b000-0000-0000-0000-000000000001', 'approved', null)$q$, '42501');
select public.c2b_admin_review_beneficiary('d412b000-0000-0000-0000-000000000002', 'approved', null);
-- ops cannot decide a screening
select pg_temp.as_user('d1000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($q$select public.c2b_admin_decide_screening((select id from public.c2b_screenings where subject_id = 'd412b000-0000-0000-0000-000000000001'), 'cleared', 'checked manually')$q$, '42501');
select pg_temp.as_user('d2000000-0000-0000-0000-00000000000b');
select public.c2b_admin_decide_screening((select id from public.c2b_screenings where subject_id = 'd412b000-0000-0000-0000-000000000001'), 'cleared', 'Source of funds checked manually');
select public.c2b_admin_review_beneficiary('d412b000-0000-0000-0000-000000000001', 'approved', null);
reset role;

-- edge rate limit: 3 allowed in the window, 4th refused
do $$ begin
  if not c2b_private.edge_rate_limit('t', 'ip1', 3, interval '10 minutes') then raise exception 'FAIL rl1'; end if;
  if not c2b_private.edge_rate_limit('t', 'ip1', 3, interval '10 minutes') then raise exception 'FAIL rl2'; end if;
  if not c2b_private.edge_rate_limit('t', 'ip1', 3, interval '10 minutes') then raise exception 'FAIL rl3'; end if;
  if c2b_private.edge_rate_limit('t', 'ip1', 3, interval '10 minutes') then raise exception 'FAIL rl4 allowed'; end if;
  if not c2b_private.edge_rate_limit('t', 'ip2', 3, interval '10 minutes') then raise exception 'FAIL rl other subject'; end if;
end $$;

-- KYB sandbox simulator: staff RPC, refused unless the project marks itself as TEST in Vault ('c2b_environment' = 'test')
do $$ begin
  if has_function_privilege('anon', 'public.c2b_admin_kyb_simulate(uuid, text)', 'execute') then
    raise exception 'FAIL: anon can execute the KYB simulator';
  end if;
end $$;
select pg_temp.as_user('d1000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($q$select public.c2b_admin_kyb_simulate('d4120000-0000-0000-0000-000000000001', 'green')$q$, '42501');
reset role;
-- without the TEST marker (PROD situation) even compliance is refused
delete from vault.secrets where name = 'c2b_environment';
select pg_temp.as_user('d2000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($q$select public.c2b_admin_kyb_simulate('d4120000-0000-0000-0000-000000000001', 'green')$q$, '42501');
reset role;
select vault.create_secret('test', 'c2b_environment');
select pg_temp.as_user('d2000000-0000-0000-0000-00000000000b');
do $$ begin perform public.c2b_admin_kyb_simulate('d4120000-0000-0000-0000-000000000001', 'red'); end $$;
do $$ begin
  if (select provider_verdict from public.c2b_kyb_cases where company_id = 'd4120000-0000-0000-0000-000000000001' order by created_at desc limit 1) <> 'red' then
    raise exception 'FAIL: simulator did not record RED verdict';
  end if;
end $$;
