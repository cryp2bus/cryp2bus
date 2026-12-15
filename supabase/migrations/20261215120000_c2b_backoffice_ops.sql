-- Back office: overview queues with the age of the oldest item, commission & turnover report,
-- lead → first deal funnel and SLA metrics. All staff-only (ops / compliance / admin with second factor) and read-only.
insert into public.c2b_rpc_roles (fn, roles, note) values
  ('c2b_admin_overview', '{ops,compliance,admin}', 'Back office overview: queue sizes and the oldest item in each'),
  ('c2b_admin_commission', '{ops,compliance,admin}', 'Commission and turnover report'),
  ('c2b_admin_funnel_sla', '{ops,compliance,admin}', 'Analytics: lead to first deal funnel, onboarding and support response times')
on conflict (fn) do update set roles = excluded.roles, note = excluded.note;

-- Overview: one call for every work queue. "oldest" = when the oldest item in the queue started waiting.
create or replace function public.c2b_admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform c2b_private.c2b_require_staff(array['ops', 'compliance', 'admin']);
  select jsonb_build_object(
    'now', now(),
    'market_enabled', coalesce((select f.enabled from public.c2b_feature_flags f where f.key = 'marketplace_enabled'), false),
    'leads_new', (select jsonb_build_object('n', count(*), 'oldest', min(created_at)) from cryp2bus.leads where status = 'new'),
    'kyb', (select jsonb_build_object('n', count(*), 'oldest', min(coalesce(submitted_at, updated_at))) from public.c2b_companies where status = 'submitted'),
    'kyt', (select jsonb_build_object('n', count(*), 'oldest', min(created_at)) from public.c2b_screenings
             where result in ('review', 'blocked') and decision is null),
    'beneficiaries', (select jsonb_build_object('n', count(*), 'oldest', min(created_at)) from public.c2b_beneficiaries where status = 'pending'),
    'to_quote', (select jsonb_build_object('n', count(*), 'oldest', min(created_at)) from public.c2b_requests where status = 'pending'),
    'to_execute', (select jsonb_build_object('n', count(*), 'oldest', min(coalesce(accepted_at, updated_at))) from public.c2b_requests where status = 'accepted'),
    'to_confirm', (select jsonb_build_object('n', count(*), 'oldest', min(coalesce(prepared_at, updated_at))) from public.c2b_requests where status = 'awaiting_confirmation'),
    'fees', (select jsonb_build_object('n', count(*), 'oldest', min(proposed_at)) from public.c2b_fee_changes where status = 'pending'),
    'disputes', (select jsonb_build_object('n', count(*), 'oldest', min(created_at)) from public.c2b_disputes where status in ('open', 'resolution_proposed')),
    'support_waiting', (select jsonb_build_object('n', count(*), 'oldest', min(last_message_at)) from public.c2b_support_tickets
                         where status <> 'resolved' and last_side = 'client'),
    'market', (select jsonb_build_object('n', count(*), 'oldest', min(updated_at)) from public.mp_trades
                where status in ('activated', 'payment_confirmed', 'release_prepared', 'disputed', 'payment_reported'))
  ) into v;
  return v;
end $$;

-- Commission & turnover for executed desk requests (by execution date, UTC) plus completed marketplace trades.
-- Fee = the fee stored in the accepted quote (exact). Spread is an estimate: fiat amount × quoted spread %.
create or replace function public.c2b_admin_commission(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_from timestamptz; v_to timestamptz; v_bucket text; v jsonb;
begin
  perform c2b_private.c2b_require_staff(array['ops', 'compliance', 'admin']);
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid period'; end if;
  if p_to - p_from > 731 then raise exception 'The period is limited to two years'; end if;
  v_from := p_from::timestamp at time zone 'UTC';
  v_to := (p_to + 1)::timestamp at time zone 'UTC';
  v_bucket := case when p_to - p_from <= 62 then 'day' else 'month' end;
  with r as (
    select q.id, q.ref, q.kind, q.asset, coalesce(nullif(q.fiat, ''), 'EUR') as fiat, q.company_id, c.legal_name as company,
           coalesce(q.confirmed_at, q.updated_at) as executed_at,
           coalesce(q.quote_fiat_amount, case when q.amount_unit = 'fiat' then q.amount end, 0) as volume,
           coalesce(q.quote_asset_amount, case when q.amount_unit = 'asset' then q.amount end, 0) as asset_amount,
           coalesce(q.quote_fee_amount, 0) as fee,
           round(coalesce(q.quote_fiat_amount, 0) * coalesce(q.quote_spread_pct, 0) / 100, 2) as spread_est,
           q.quote_fee_pct as fee_pct, q.quote_spread_pct as spread_pct
      from public.c2b_requests q join public.c2b_companies c on c.id = q.company_id
     where q.status = 'executed' and coalesce(q.confirmed_at, q.updated_at) >= v_from and coalesce(q.confirmed_at, q.updated_at) < v_to
  ), t as (
    select m.asset, m.fiat, m.amount, m.fiat_total, m.seller_fee + m.buyer_fee as fee
      from public.mp_trades m where m.status = 'completed' and m.updated_at >= v_from and m.updated_at < v_to
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'bucket', v_bucket,
    'totals', coalesce((select jsonb_agg(to_jsonb(s) order by s.volume desc) from (
        select fiat, count(*) as deals, count(distinct company_id) as clients, round(sum(volume), 2) as volume, round(sum(fee), 2) as fee,
               round(sum(spread_est), 2) as spread_est from r group by fiat) s), '[]'::jsonb),
    'by_client', coalesce((select jsonb_agg(to_jsonb(s) order by s.fee desc, s.volume desc) from (
        select company_id, company, fiat, count(*) as deals, round(sum(volume), 2) as volume, round(sum(fee), 2) as fee,
               round(sum(spread_est), 2) as spread_est, max(executed_at) as last_deal from r group by company_id, company, fiat) s), '[]'::jsonb),
    'by_asset', coalesce((select jsonb_agg(to_jsonb(s) order by s.volume desc) from (
        select asset, fiat, count(*) as deals, round(sum(asset_amount), 8) as asset_amount, round(sum(volume), 2) as volume,
               round(sum(fee), 2) as fee, round(sum(spread_est), 2) as spread_est from r group by asset, fiat) s), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(to_jsonb(s) order by s.bucket) from (
        select date_trunc(v_bucket, executed_at at time zone 'UTC')::date as bucket, fiat, count(*) as deals,
               round(sum(volume), 2) as volume, round(sum(fee), 2) as fee from r group by 1, fiat) s), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(to_jsonb(s) order by s.executed_at desc) from (
        select ref, executed_at, company, kind, asset, fiat, asset_amount, volume, fee_pct, fee, spread_pct, spread_est from r
         order by executed_at desc limit 5000) s), '[]'::jsonb),
    'market', coalesce((select jsonb_agg(to_jsonb(s) order by s.trades desc) from (
        select asset, fiat, count(*) as trades, round(sum(amount), 8) as amount, round(sum(fiat_total), 2) as fiat_total,
               round(sum(fee), 8) as fee from t group by asset, fiat) s), '[]'::jsonb)
  ) into v;
  return v;
end $$;

-- Funnel (cohort of leads received in the period) and SLA metrics.
create or replace function public.c2b_admin_funnel_sla(p_days int default 90) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 90), 365));
  v_from timestamptz;
  v jsonb;
begin
  perform c2b_private.c2b_require_staff(array['ops', 'compliance', 'admin']);
  v_from := date_trunc('day', now()) - make_interval(days => v_days - 1);
  with l as (
    select ld.id, ld.created_at, ld.status, ld.company_id, c.status as cstatus, c.submitted_at, c.reviewed_at,
           (select min(coalesce(q.confirmed_at, q.updated_at)) from public.c2b_requests q
             where q.company_id = ld.company_id and q.status = 'executed') as first_deal
      from cryp2bus.leads ld left join public.c2b_companies c on c.id = ld.company_id
     where ld.created_at >= v_from
  ), k as (
    select submitted_at, reviewed_at from public.c2b_companies
     where reviewed_at >= v_from and submitted_at is not null and reviewed_at >= submitted_at and status in ('approved', 'rejected')
  ), st as (
    select t.id, t.status, t.created_at, t.last_side, t.last_message_at,
           (select min(m.created_at) from public.c2b_support_messages m where m.ticket_id = t.id and m.side = 'operator') as first_reply
      from public.c2b_support_tickets t
  )
  select jsonb_build_object(
    'days', v_days, 'from', v_from,
    'funnel', jsonb_build_object(
      'leads', (select count(*) from l),
      'rejected', (select count(*) from l where status = 'rejected'),
      'signed_up', (select count(*) from l where company_id is not null),
      'kyb_submitted', (select count(*) from l where submitted_at is not null),
      'kyb_approved', (select count(*) from l where cstatus = 'approved'),
      'first_deal', (select count(*) from l where first_deal is not null),
      'median_days_to_approved', (select round((percentile_cont(0.5) within group (order by extract(epoch from reviewed_at - created_at) / 86400))::numeric, 1)
                                    from l where cstatus = 'approved' and reviewed_at >= created_at),
      'median_days_to_first_deal', (select round((percentile_cont(0.5) within group (order by extract(epoch from first_deal - created_at) / 86400))::numeric, 1)
                                      from l where first_deal >= created_at)),
    'kyb_review', jsonb_build_object(
      'reviewed', (select count(*) from k),
      'median_hours', (select round((percentile_cont(0.5) within group (order by extract(epoch from reviewed_at - submitted_at) / 3600))::numeric, 1) from k)),
    'support', jsonb_build_object(
      'created', (select count(*) from st where created_at >= v_from),
      'answered', (select count(*) from st where created_at >= v_from and first_reply is not null),
      'within_24h', (select count(*) from st where created_at >= v_from and first_reply <= created_at + interval '24 hours'),
      'median_first_reply_hours', (select round((percentile_cont(0.5) within group (order by extract(epoch from first_reply - created_at) / 3600))::numeric, 1)
                                     from st where created_at >= v_from and first_reply is not null),
      'open', (select count(*) from st where status <> 'resolved'),
      'open_median_age_hours', (select round((percentile_cont(0.5) within group (order by extract(epoch from now() - created_at) / 3600))::numeric, 1)
                                  from st where status <> 'resolved'),
      'open_oldest', (select min(created_at) from st where status <> 'resolved'),
      'waiting', (select count(*) from st where status <> 'resolved' and last_side = 'client'),
      'waiting_oldest', (select min(last_message_at) from st where status <> 'resolved' and last_side = 'client'))
  ) into v;
  return v;
end $$;

revoke execute on function public.c2b_admin_overview(), public.c2b_admin_commission(date, date), public.c2b_admin_funnel_sla(int) from public, anon;
grant execute on function public.c2b_admin_overview(), public.c2b_admin_commission(date, date), public.c2b_admin_funnel_sla(int) to authenticated;
