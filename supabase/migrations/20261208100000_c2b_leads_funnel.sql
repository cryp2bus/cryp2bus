-- Back office "Leads" funnel: how many leads in a period reached each stage, conversion between stages,
-- current status split, sources, and how fast staff react (first contact / invitation).
-- Read-only, staff only (ops / compliance / admin with second factor), like the other lead RPCs.

insert into public.c2b_rpc_roles (fn, roles, note) values
  ('c2b_admin_leads_funnel', '{ops,compliance,admin}', 'Leads: funnel summary')
on conflict (fn) do update set roles = excluded.roles, note = excluded.note;

create or replace function public.c2b_admin_leads_funnel(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 3650));
  v jsonb;
begin
  perform c2b_private.c2b_require_leads_staff();
  with l as (
    select id, status, created_at, coalesce(nullif(source, ''), 'website') as source
      from cryp2bus.leads where created_at >= now() - make_interval(days => v_days)
  ), ev as (
    select e.entity_id, e.to_status, min(e.at) as first_at
      from public.c2b_state_events e join l on l.id = e.entity_id
     where e.entity = 'lead' group by e.entity_id, e.to_status
  ), reached as (
    -- a stage counts as reached when the lead is in it now, or was moved into it (or a later stage) at any time
    select l.id,
      true as r_new,
      l.status in ('contacted', 'invited', 'kyb', 'active') or exists (select 1 from ev where ev.entity_id = l.id and ev.to_status in ('contacted', 'invited', 'kyb', 'active')) as r_contacted,
      l.status in ('invited', 'kyb', 'active') or exists (select 1 from ev where ev.entity_id = l.id and ev.to_status in ('invited', 'kyb', 'active')) as r_invited,
      l.status in ('kyb', 'active') or exists (select 1 from ev where ev.entity_id = l.id and ev.to_status in ('kyb', 'active')) as r_kyb,
      l.status = 'active' or exists (select 1 from ev where ev.entity_id = l.id and ev.to_status = 'active') as r_active
    from l
  )
  select jsonb_build_object(
    'days', v_days,
    'total', (select count(*) from l),
    'reached', jsonb_build_object(
      'new', (select count(*) from reached),
      'contacted', (select count(*) from reached where r_contacted),
      'invited', (select count(*) from reached where r_invited),
      'kyb', (select count(*) from reached where r_kyb),
      'active', (select count(*) from reached where r_active)),
    'current', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from l group by status) s), '{}'::jsonb),
    'sources', coalesce((select jsonb_object_agg(source, n) from (select source, count(*) n from l group by source) s), '{}'::jsonb),
    'median_hours_to_contact', (select round((percentile_cont(0.5) within group (order by extract(epoch from (ev.first_at - l.created_at)) / 3600))::numeric, 1)
       from l join ev on ev.entity_id = l.id and ev.to_status in ('contacted', 'invited')
       where ev.first_at = (select min(e2.first_at) from ev e2 where e2.entity_id = l.id and e2.to_status in ('contacted', 'invited'))),
    'unassigned_open', (select count(*) from cryp2bus.leads x where x.assigned_to is null and x.status in ('new', 'contacted')),
    'stale_new', (select count(*) from cryp2bus.leads x where x.status = 'new' and x.created_at < now() - interval '2 days')
  ) into v;
  return v;
end $$;

revoke execute on function public.c2b_admin_leads_funnel(int) from public, anon;
grant execute on function public.c2b_admin_leads_funnel(int) to authenticated;
