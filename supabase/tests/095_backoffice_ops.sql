-- Back office ops RPCs: overview queues with age, commission report (fee exact, spread estimate), funnel/SLA. Staff only.
create function pg_temp.as_user(p_id uuid, p_aal text default 'aal2') returns void language sql security definer as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', p_aal, 'email', (select email from auth.users where id = p_id))::text, true);
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values ('f9500000-0000-0000-0000-00000000000a', 'bo-ops@example.test'),
             ('f9500000-0000-0000-0000-00000000000b', 'bo-client@example.test')) u(id, email);
insert into public.c2b_admins (user_id, email) values ('f9500000-0000-0000-0000-00000000000a', 'bo-ops@example.test');
delete from public.c2b_staff_roles where user_id = 'f9500000-0000-0000-0000-00000000000a' and role <> 'ops';
insert into public.c2b_staff_roles (user_id, role) values ('f9500000-0000-0000-0000-00000000000a', 'ops') on conflict do nothing;
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('f95c0000-0000-0000-0000-000000000001', 'BO Client GmbH', 'f9500000-0000-0000-0000-00000000000b', 'bo-client@example.test', 'approved');
insert into public.c2b_requests (id, company_id, created_by, kind, asset, fiat, amount, amount_unit, destination, ref, status,
  quote_fee_pct, quote_spread_pct, quote_asset_amount, quote_fiat_amount, quote_fee_amount, quote_total_fiat, confirmed_at) values
  ('f95e0000-0000-0000-0000-000000000001', 'f95c0000-0000-0000-0000-000000000001', 'f9500000-0000-0000-0000-00000000000b', 'buy', 'USDT', 'EUR',
   10050, 'fiat', 'TExampleExampleExampleExampleExam', 'BO-EXEC-1', 'executed', 0.5, 0.2, 10800, 10000, 50, 10050, now()),
  ('f95e0000-0000-0000-0000-000000000002', 'f95c0000-0000-0000-0000-000000000001', 'f9500000-0000-0000-0000-00000000000b', 'buy', 'USDT', 'EUR',
   500, 'fiat', 'TExampleExampleExampleExampleExam', 'BO-PEND-1', 'pending', null, null, null, null, null, null, null);
insert into cryp2bus.leads (email, company, status, raw, company_id, created_at)
values ('bo-client@example.test', 'BO Client GmbH', 'active', '{}'::jsonb, 'f95c0000-0000-0000-0000-000000000001', now() - interval '3 days');

set local role authenticated;
select pg_temp.as_user('f9500000-0000-0000-0000-00000000000b');
do $$ begin
  begin perform public.c2b_admin_overview(); raise exception 'FAIL: client read overview';
  exception when insufficient_privilege then null; end;
  begin perform public.c2b_admin_commission(current_date - 30, current_date); raise exception 'FAIL: client read commission';
  exception when insufficient_privilege then null; end;
  begin perform public.c2b_admin_funnel_sla(30); raise exception 'FAIL: client read funnel';
  exception when insufficient_privilege then null; end;
end $$;

select pg_temp.as_user('f9500000-0000-0000-0000-00000000000a', 'aal1');
do $$ begin
  begin perform public.c2b_admin_overview(); raise exception 'FAIL: staff without second factor read overview';
  exception when insufficient_privilege then null; end;
end $$;

select pg_temp.as_user('f9500000-0000-0000-0000-00000000000a');
do $$ declare o jsonb; c jsonb; f jsonb; row jsonb; begin
  o := public.c2b_admin_overview();
  if (o->'to_quote'->>'n')::int < 1 or o->'to_quote'->>'oldest' is null then raise exception 'FAIL: overview to_quote %', o->'to_quote'; end if;
  if o->'kyb' is null or o->'support_waiting' is null or o->'leads_new' is null or o->'kyt' is null then raise exception 'FAIL: overview shape %', o; end if;
  c := public.c2b_admin_commission(current_date - 6, current_date);
  select x into row from jsonb_array_elements(c->'rows') x where x->>'ref' = 'BO-EXEC-1';
  if row is null then raise exception 'FAIL: executed deal missing in report'; end if;
  if (row->>'fee')::numeric <> 50 or (row->>'volume')::numeric <> 10000 or (row->>'spread_est')::numeric <> 20 then raise exception 'FAIL: row figures %', row; end if;
  if exists (select 1 from jsonb_array_elements(c->'rows') x where x->>'ref' = 'BO-PEND-1') then raise exception 'FAIL: pending deal in report'; end if;
  if not exists (select 1 from jsonb_array_elements(c->'by_client') x where x->>'company' = 'BO Client GmbH' and (x->>'fee')::numeric = 50) then
    raise exception 'FAIL: by_client %', c->'by_client'; end if;
  if c->>'bucket' <> 'day' then raise exception 'FAIL: bucket %', c->>'bucket'; end if;
  if public.c2b_admin_commission(current_date - 200, current_date)->>'bucket' <> 'month' then raise exception 'FAIL: month bucket'; end if;
  begin perform public.c2b_admin_commission(current_date, current_date - 1); raise exception 'FAIL: reversed period accepted';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform public.c2b_admin_commission(current_date - 800, current_date); raise exception 'FAIL: too long period accepted';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  f := public.c2b_admin_funnel_sla(30);
  if (f->'funnel'->>'leads')::int < 1 or (f->'funnel'->>'first_deal')::int < 1 or (f->'funnel'->>'kyb_approved')::int < 1 then
    raise exception 'FAIL: funnel %', f->'funnel'; end if;
  if f->'support' is null or f->'kyb_review' is null then raise exception 'FAIL: funnel shape %', f; end if;
end $$;
reset role;
