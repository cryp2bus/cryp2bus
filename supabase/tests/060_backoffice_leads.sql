-- Back office leads: statuses, transitions + history, notes, assignee, invite via outbox, role gating, auto-link to company.
create function pg_temp.as_user(p_id uuid, p_aal text default 'aal2') returns void language sql security definer as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', p_aal, 'email', (select email from auth.users where id = p_id))::text, true);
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

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values
  ('e1000000-0000-0000-0000-00000000000a', 'lead-ops@example.test'),
  ('e2000000-0000-0000-0000-00000000000b', 'lead-comp@example.test'),
  ('e3000000-0000-0000-0000-00000000000c', 'lead-client@example.test')
) u(id, email);
insert into public.c2b_admins (user_id, email) values ('e1000000-0000-0000-0000-00000000000a', 'lead-ops@example.test'),
  ('e2000000-0000-0000-0000-00000000000b', 'lead-comp@example.test');
delete from public.c2b_staff_roles where user_id = 'e1000000-0000-0000-0000-00000000000a' and role <> 'ops';
delete from public.c2b_staff_roles where user_id = 'e2000000-0000-0000-0000-00000000000b' and role <> 'compliance';

insert into cryp2bus.leads (id, company, country, name, email, raw) values
  ('e1ea0000-0000-0000-0000-000000000001', 'Lead One GmbH', 'DE', 'One', 'lead-one@example.test', '{}'),
  ('e1ea0000-0000-0000-0000-000000000002', 'Lead Two SA', 'FR', 'Two', 'lead-two@example.test', '{}');

-- client: refused
set local role authenticated;
select pg_temp.as_user('e3000000-0000-0000-0000-00000000000c');
select pg_temp.expect_error($$select public.c2b_admin_leads_list()$$, '42501');
select pg_temp.expect_error($$select public.c2b_admin_lead_invite('e1ea0000-0000-0000-0000-000000000001')$$, '42501');
-- staff without second factor: refused
select pg_temp.as_user('e1000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.expect_error($$select public.c2b_admin_leads_list()$$, '42501');

-- ops: list, status, note, assign, invite
select pg_temp.as_user('e1000000-0000-0000-0000-00000000000a');
do $$ declare v jsonb; begin
  v := public.c2b_admin_leads_list(null, null, 'Lead One');
  if jsonb_array_length(v->'rows') <> 1 then raise exception 'FAIL: search'; end if;
  perform public.c2b_admin_lead_set_status('e1ea0000-0000-0000-0000-000000000001', 'contacted', 'Called');
  v := public.c2b_admin_lead_add_note('e1ea0000-0000-0000-0000-000000000001', 'Wants USDT payouts');
  if jsonb_array_length(v->'notes') <> 1 then raise exception 'FAIL: note'; end if;
  perform public.c2b_admin_lead_assign('e1ea0000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-00000000000b');
  v := public.c2b_admin_lead_invite('e1ea0000-0000-0000-0000-000000000001');
  if v->'lead'->>'status' <> 'invited' then raise exception 'FAIL: invite status %', v->'lead'->>'status'; end if;
  if jsonb_array_length(v->'history') <> 2 then raise exception 'FAIL: history %', v->'history'; end if;
end $$;
-- invalid transition invited -> contacted is allowed; active -> contacted is not
select public.c2b_admin_lead_set_status('e1ea0000-0000-0000-0000-000000000002', 'rejected', 'Not a fit');
select pg_temp.expect_error($$select public.c2b_admin_lead_set_status('e1ea0000-0000-0000-0000-000000000002', 'active')$$, '23514');
select pg_temp.expect_error($$select public.c2b_admin_lead_invite('e1ea0000-0000-0000-0000-000000000002')$$, 'P0001');
reset role;

do $$ begin
  if not exists (select 1 from public.c2b_notifications where template = 'lead.invited' and to_email = 'lead-one@example.test' and audience = 'invite') then
    raise exception 'FAIL: invitation not queued';
  end if;
  if (select assigned_to from cryp2bus.leads where id = 'e1ea0000-0000-0000-0000-000000000001') <> 'e2000000-0000-0000-0000-00000000000b' then
    raise exception 'FAIL: assignee';
  end if;
end $$;

-- applicant registers and opens a company: lead -> kyb and linked; KYB approved -> active
insert into public.c2b_companies (id, legal_name, owner_id, owner_email, status) values
  ('e1c00000-0000-0000-0000-000000000001', 'Lead One GmbH', 'e3000000-0000-0000-0000-00000000000c', 'Lead-One@example.test', 'draft');
do $$ begin
  if (select status from cryp2bus.leads where id = 'e1ea0000-0000-0000-0000-000000000001') <> 'kyb'
     or (select company_id from cryp2bus.leads where id = 'e1ea0000-0000-0000-0000-000000000001') is null then
    raise exception 'FAIL: lead not linked / not kyb';
  end if;
end $$;
update public.c2b_companies set status = 'submitted' where id = 'e1c00000-0000-0000-0000-000000000001';
update public.c2b_companies set status = 'approved' where id = 'e1c00000-0000-0000-0000-000000000001';
do $$ begin
  if (select status from cryp2bus.leads where id = 'e1ea0000-0000-0000-0000-000000000001') <> 'active' then
    raise exception 'FAIL: lead not active after KYB approval';
  end if;
  raise notice 'ok: back office leads';
end $$;
