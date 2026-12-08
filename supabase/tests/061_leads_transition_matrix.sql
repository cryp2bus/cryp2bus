-- Leads QA: every status pair is checked against the transition table; reject needs a reason;
-- assignee must be staff; empty notes refused; wrong roles refused.
create function pg_temp.as_user(p_id uuid, p_aal text default 'aal2') returns void language sql security definer as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'aal', p_aal, 'email', (select email from auth.users where id = p_id))::text, true);
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}', '{}'
from (values
  ('f1000000-0000-0000-0000-00000000000a', 'mx-ops@example.test'),
  ('f3000000-0000-0000-0000-00000000000c', 'mx-client@example.test')
) u(id, email);
insert into public.c2b_admins (user_id, email) values ('f1000000-0000-0000-0000-00000000000a', 'mx-ops@example.test');
delete from public.c2b_staff_roles where user_id = 'f1000000-0000-0000-0000-00000000000a' and role <> 'ops';

-- seed one lead per (from, to) pair directly in status "from" (as owner, guard off)
create temp table mx_pairs as
select gen_random_uuid() as id, f, t from unnest(array['new','contacted','invited','kyb','active','rejected']) f
cross join unnest(array['new','contacted','invited','kyb','active','rejected']) t where f <> t;
grant select on mx_pairs to authenticated;
alter table cryp2bus.leads disable trigger cryp2bus_leads_status_guard;
insert into cryp2bus.leads (id, company, email, status, raw)
select id, 'MX ' || f || '>' || t, 'mx-' || f || '-' || t || '@example.test', f, '{}' from mx_pairs;
alter table cryp2bus.leads enable trigger cryp2bus_leads_status_guard;

set local role authenticated;
select pg_temp.as_user('f1000000-0000-0000-0000-00000000000a');
do $$
declare r record; ok boolean; allowed boolean; n int := 0;
begin
  for r in select * from mx_pairs loop
    allowed := exists (select 1 from public.c2b_state_transitions where entity = 'lead' and from_status = r.f and to_status = r.t
      and actor_kinds && array['ops', 'admin', 'compliance']);
    begin
      perform public.c2b_admin_lead_set_status(r.id, r.t, 'QA reason');
      ok := true;
    exception when others then ok := false;
    end;
    if ok <> allowed then raise exception 'FAIL: % -> % succeeded=% but transitions allow=%', r.f, r.t, ok, allowed; end if;
    n := n + 1;
  end loop;
  raise notice 'ok: % status pairs checked', n;
end $$;
reset role;

insert into cryp2bus.leads (id, company, email, raw) values ('f1ea0000-0000-0000-0000-000000000001', 'MX checks', 'mx-checks@example.test', '{}');
set local role authenticated;
select pg_temp.as_user('f1000000-0000-0000-0000-00000000000a');
do $$ declare v_id uuid := 'f1ea0000-0000-0000-0000-000000000001'; ok boolean; begin
  -- reject without a reason
  begin perform public.c2b_admin_lead_set_status(v_id, 'rejected', null); ok := true; exception when others then ok := false; end;
  if ok then raise exception 'FAIL: reject without reason accepted'; end if;
  -- assignee must be staff
  begin perform public.c2b_admin_lead_assign(v_id, 'f3000000-0000-0000-0000-00000000000c'); ok := true; exception when others then ok := false; end;
  if ok then raise exception 'FAIL: client accepted as assignee'; end if;
  -- empty note
  begin perform public.c2b_admin_lead_add_note(v_id, '   '); ok := true; exception when others then ok := false; end;
  if ok then raise exception 'FAIL: empty note accepted'; end if;
  -- rejected -> new (reopen) works and history keeps both steps
  perform public.c2b_admin_lead_set_status(v_id, 'rejected', 'Not a fit');
  perform public.c2b_admin_lead_set_status(v_id, 'new', 'Reopened');
  if jsonb_array_length(public.c2b_admin_lead_detail(v_id)->'history') <> 2 then raise exception 'FAIL: reopen history'; end if;
  -- client refused on every staff RPC
  perform pg_temp.as_user('f3000000-0000-0000-0000-00000000000c');
  begin perform public.c2b_admin_lead_detail(v_id); ok := true; exception when others then ok := false; end;
  if ok then raise exception 'FAIL: client read lead detail'; end if;
  begin perform public.c2b_admin_lead_set_status(v_id, 'contacted', null); ok := true; exception when others then ok := false; end;
  if ok then raise exception 'FAIL: client changed status'; end if;
  begin perform public.c2b_admin_lead_create('X', 'x@example.test', null, null, null, null); ok := true; exception when others then ok := false; end;
  if ok then raise exception 'FAIL: client created lead'; end if;
  raise notice 'ok: lead checks';
end $$;
reset role;
