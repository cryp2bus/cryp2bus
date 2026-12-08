-- Leads funnel summary: stage counts (reached now or earlier), current split, staff-only.
create function pg_temp.as_user(p_id uuid, p_aal text default 'aal2') returns void language sql security definer as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', p_aal, 'email', (select email from auth.users where id = p_id))::text, true);
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values ('f5000000-0000-0000-0000-00000000000a', 'fn-ops@example.test'), ('f6000000-0000-0000-0000-00000000000c', 'fn-client@example.test')) u(id, email);
insert into public.c2b_admins (user_id, email) values ('f5000000-0000-0000-0000-00000000000a', 'fn-ops@example.test');
delete from public.c2b_staff_roles where user_id = 'f5000000-0000-0000-0000-00000000000a' and role <> 'ops';
delete from cryp2bus.lead_notes;
delete from cryp2bus.leads;
insert into cryp2bus.leads (id, company, email, raw) values
  ('f5ea0000-0000-0000-0000-000000000001', 'F1', 'f1@example.test', '{}'),
  ('f5ea0000-0000-0000-0000-000000000002', 'F2', 'f2@example.test', '{}'),
  ('f5ea0000-0000-0000-0000-000000000003', 'F3', 'f3@example.test', '{}'),
  ('f5ea0000-0000-0000-0000-000000000004', 'F4', 'f4@example.test', '{}');
set local role authenticated;
select pg_temp.as_user('f5000000-0000-0000-0000-00000000000a');
select public.c2b_admin_lead_set_status('f5ea0000-0000-0000-0000-000000000001', 'contacted', null);
select public.c2b_admin_lead_set_status('f5ea0000-0000-0000-0000-000000000001', 'invited', null);
select public.c2b_admin_lead_set_status('f5ea0000-0000-0000-0000-000000000001', 'kyb', null);
select public.c2b_admin_lead_set_status('f5ea0000-0000-0000-0000-000000000002', 'contacted', null);
select public.c2b_admin_lead_set_status('f5ea0000-0000-0000-0000-000000000002', 'rejected', 'Not a fit');
do $$ declare v jsonb; begin
  v := public.c2b_admin_leads_funnel(30);
  if (v->>'total')::int <> 4 then raise exception 'FAIL: total %', v; end if;
  if (v->'reached'->>'contacted')::int <> 2 then raise exception 'FAIL: contacted reached %', v->'reached'; end if;
  if (v->'reached'->>'invited')::int <> 1 or (v->'reached'->>'kyb')::int <> 1 or (v->'reached'->>'active')::int <> 0 then raise exception 'FAIL: later stages %', v->'reached'; end if;
  if (v->'current'->>'rejected')::int <> 1 or (v->'current'->>'new')::int <> 2 then raise exception 'FAIL: current %', v->'current'; end if;
  if v->>'median_hours_to_contact' is null then raise exception 'FAIL: median'; end if;
  if (v->>'unassigned_open')::int <> 2 then raise exception 'FAIL: unassigned %', v; end if;
end $$;
select pg_temp.as_user('f6000000-0000-0000-0000-00000000000c');
do $$ begin
  perform public.c2b_admin_leads_funnel(30);
  raise exception 'FAIL: client read the funnel';
exception when insufficient_privilege then null;
end $$;
reset role;
