-- KYT: automatic screening points reach a real vendor without code changes.
-- Before: the SQL triggers (wallet added, marketplace movement recorded, desk execution recorded) called
-- c2b_private.c2b_record_screening, which computes a result only for the mock provider and raises for
-- Chainalysis / Elliptic. Now, when the configured KYT provider is not 'mock', the trigger enqueues a job in
-- c2b_private.kyt_jobs and asks the edge worker c2b-kyt-worker (pg_net, cron secret from Vault) to process it;
-- pg_cron also calls the worker every 2 minutes as a retry. The worker screens through the provider adapter
-- (_shared/providers.ts) and stores the normalised result in public.c2b_screenings.
-- While a job is open (or failed) the checker stays blocked for that subject: no result is invented.
-- Mock stays the default: with provider 'mock' nothing changes.

create table c2b_private.kyt_jobs (
  id bigint generated always as identity primary key,
  subject_type text not null check (subject_type in ('beneficiary', 'movement', 'request')),
  subject_id uuid not null,
  company_id uuid,
  check_type text not null check (check_type in ('address', 'transaction')),
  address text,
  tx_reference text,
  asset text,
  network text,
  provider text not null check (provider in ('chainalysis', 'elliptic')),
  status text not null default 'queued' check (status in ('queued', 'processing', 'done', 'failed')),
  attempts int not null default 0,
  last_error text,
  screening_id uuid references public.c2b_screenings(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index kyt_jobs_open_idx on c2b_private.kyt_jobs (status, id) where status in ('queued', 'processing', 'failed');
create index kyt_jobs_subject_idx on c2b_private.kyt_jobs (subject_type, subject_id);
alter table c2b_private.kyt_jobs enable row level security;
revoke all on c2b_private.kyt_jobs from public, anon, authenticated;

-- Wake the worker (fire and forget). Needs Vault c2b_functions_url and c2b_cron_secret.
create or replace function c2b_private.c2b_kyt_kick_worker() returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'c2b_functions_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'c2b_cron_secret';
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(url := v_url || '/c2b-kyt-worker',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-c2b-cron', v_secret),
    body := '{}'::jsonb, timeout_milliseconds := 20000);
exception when others then
  null; -- the scheduled retry picks the job up
end $$;

create or replace function c2b_private.c2b_kyt_enqueue(
  p_subject_type text, p_subject_id uuid, p_company uuid, p_check_type text,
  p_address text, p_tx text, p_asset text, p_network text
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_provider text := c2b_private.c2b_provider('kyt');
begin
  if v_provider = 'mock' then
    perform c2b_private.c2b_record_screening(p_subject_type, p_subject_id, p_company, p_check_type, p_address, p_tx, p_asset, p_network);
    return;
  end if;
  insert into c2b_private.kyt_jobs (subject_type, subject_id, company_id, check_type, address, tx_reference, asset, network, provider)
  values (p_subject_type, p_subject_id, p_company, p_check_type, left(p_address, 200), left(p_tx, 200), p_asset, p_network, v_provider);
  if p_subject_type = 'movement' then
    update public.mp_movements set kyt_status = 'flagged' where id = p_subject_id;
  end if;
  perform c2b_private.c2b_kyt_kick_worker();
end $$;

-- Automatic screening points now go through the enqueue helper.
create or replace function c2b_private.c2b_screen_beneficiary_ins() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'wallet' and public.c2b_feature_enabled('kyt_screening') then
    perform c2b_private.c2b_kyt_enqueue('beneficiary', new.id, new.company_id, 'address', new.address, null, null, new.network);
  end if;
  return new;
end $$;

create or replace function c2b_private.c2b_screen_movement_ins() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades;
begin
  if public.c2b_feature_enabled('kyt_screening') then
    select * into t from public.mp_trades where id = new.trade_id;
    perform c2b_private.c2b_kyt_enqueue('movement', new.id, t.seller_company_id, 'transaction', new.address, new.tx_reference, new.asset, t.network);
  end if;
  return new;
end $$;

create or replace function c2b_private.c2b_screen_request_exec() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'awaiting_confirmation' and old.status is distinct from new.status and public.c2b_feature_enabled('kyt_screening') then
    perform c2b_private.c2b_kyt_enqueue('request', new.id, new.company_id, 'transaction', new.destination, new.tx_reference, new.asset, new.network);
  end if;
  return new;
end $$;

-- Checker gate: an open or failed vendor job means "not screened yet" -> blocked.
create or replace function c2b_private.c2b_screening_blocks(p_subject_type text, p_subject_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from c2b_private.kyt_jobs j
                  where j.subject_type = p_subject_type and j.subject_id = p_subject_id and j.status <> 'done')
      or coalesce((
    select s.result in ('review', 'blocked') and s.decision is distinct from 'cleared'
      from public.c2b_screenings s
     where s.subject_type = p_subject_type and s.subject_id = p_subject_id
     order by s.created_at desc limit 1), false);
$$;

-- Staff "Re-screen": mock computes locally (unchanged); a real provider queues a job.
create or replace function public.c2b_admin_rescreen(p_subject_type text, p_subject_id uuid) returns public.c2b_screenings
language plpgsql security definer set search_path = '' as $$
declare s public.c2b_screenings; b public.c2b_beneficiaries; m public.mp_movements; r public.c2b_requests; t public.mp_trades;
        v_company uuid; v_check text; v_address text; v_tx text; v_asset text; v_network text;
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  if p_subject_type = 'beneficiary' then
    select * into b from public.c2b_beneficiaries where id = p_subject_id;
    if b.id is null or b.kind <> 'wallet' then raise exception 'Only wallets can be screened'; end if;
    v_company := b.company_id; v_check := 'address'; v_address := b.address; v_network := b.network;
  elsif p_subject_type = 'movement' then
    select * into m from public.mp_movements where id = p_subject_id;
    if m.id is null then raise exception 'Movement not found'; end if;
    select * into t from public.mp_trades where id = m.trade_id;
    v_company := t.seller_company_id; v_check := 'transaction'; v_address := m.address; v_tx := m.tx_reference; v_asset := m.asset; v_network := t.network;
  elsif p_subject_type = 'request' then
    select * into r from public.c2b_requests where id = p_subject_id;
    if r.id is null then raise exception 'Request not found'; end if;
    v_company := r.company_id; v_check := 'transaction'; v_address := r.destination; v_tx := r.tx_reference; v_asset := r.asset; v_network := r.network;
  else
    raise exception 'Unknown subject';
  end if;
  if c2b_private.c2b_provider('kyt') = 'mock' then
    return c2b_private.c2b_record_screening(p_subject_type, p_subject_id, v_company, v_check, v_address, v_tx, v_asset, v_network);
  end if;
  perform c2b_private.c2b_kyt_enqueue(p_subject_type, p_subject_id, v_company, v_check, v_address, v_tx, v_asset, v_network);
  return null;
end $$;

-- Worker API (service role only) ---------------------------------------------------------------------
create or replace function public.c2b_kyt_jobs_claim(p_limit int default 10) returns setof c2b_private.kyt_jobs
language sql security definer set search_path = '' as $$
  update c2b_private.kyt_jobs j
     set status = 'processing', attempts = attempts + 1, updated_at = now()
   where j.id in (
     select id from c2b_private.kyt_jobs
      where status = 'queued' or (status = 'processing' and updated_at < now() - interval '10 minutes')
         or (status = 'failed' and attempts < 5 and updated_at < now() - interval '10 minutes')
      order by id limit greatest(1, least(coalesce(p_limit, 10), 50))
      for update skip locked)
  returning j.*;
$$;

create or replace function public.c2b_kyt_job_complete(
  p_job bigint, p_provider text, p_risk_score int, p_risk_level text, p_result text, p_categories text[], p_external_ref text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare j c2b_private.kyt_jobs; s public.c2b_screenings;
begin
  select * into j from c2b_private.kyt_jobs where id = p_job for update;
  if j.id is null then raise exception 'Job not found'; end if;
  if j.status = 'done' then return j.screening_id; end if;
  s := c2b_private.c2b_record_screening(j.subject_type, j.subject_id, j.company_id, j.check_type, j.address, j.tx_reference, j.asset, j.network,
    p_provider, p_risk_score, p_risk_level, p_result, p_categories, p_external_ref);
  update c2b_private.kyt_jobs set status = 'done', screening_id = s.id, last_error = null, updated_at = now() where id = j.id;
  return s.id;
end $$;

create or replace function public.c2b_kyt_job_fail(p_job bigint, p_error text) returns void
language sql security definer set search_path = '' as $$
  update c2b_private.kyt_jobs set status = 'failed', last_error = left(p_error, 500), updated_at = now() where id = p_job and status <> 'done';
$$;

-- Staff overview: open / failed jobs and provider configured in the edge worker (reported by the worker is not stored).
create or replace function public.c2b_admin_kyt_jobs() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'subject_type', j.subject_type, 'subject_id', j.subject_id, 'provider', j.provider,
           'status', j.status, 'attempts', j.attempts, 'last_error', j.last_error, 'created_at', j.created_at) order by j.id desc), '[]'::jsonb)
    into v from (select * from c2b_private.kyt_jobs where status <> 'done' order by id desc limit 50) j;
  return v;
end $$;

-- Scheduled retry every 2 minutes.
select cron.unschedule('c2b-kyt-worker') where exists (select 1 from cron.job where jobname = 'c2b-kyt-worker');
select cron.schedule('c2b-kyt-worker', '*/2 * * * *', $$select c2b_private.c2b_kyt_kick_worker()
  where exists (select 1 from c2b_private.kyt_jobs where status <> 'done')$$);

revoke all on all functions in schema c2b_private from public, anon, authenticated;
revoke execute on function public.c2b_kyt_jobs_claim(int), public.c2b_kyt_job_complete(bigint, text, int, text, text, text[], text),
  public.c2b_kyt_job_fail(bigint, text) from public, anon, authenticated;
grant execute on function public.c2b_kyt_jobs_claim(int), public.c2b_kyt_job_complete(bigint, text, int, text, text, text[], text),
  public.c2b_kyt_job_fail(bigint, text) to service_role;
revoke execute on function public.c2b_admin_kyt_jobs() from public, anon;
grant execute on function public.c2b_admin_kyt_jobs() to authenticated;
