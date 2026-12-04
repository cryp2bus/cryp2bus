-- Phase 5 (ADR 0006): KYB and KYT provider adapters, mock/sandbox mode.
-- Provider-agnostic: the database stores the normalised result (provider, verdict, risk score, external ref).
-- The edge functions c2b-compliance (authenticated) and c2b-kyb-webhook (signed webhooks) talk to the
-- provider through one TypeScript interface (supabase/functions/_shared/providers.ts). The mock adapters
-- emulate a Sumsub-style KYB applicant flow and Chainalysis/Elliptic-style address and transaction screening.
-- Both switches are feature flags, OFF by default (PROD stays unchanged until a provider contract exists).
-- Whether a vendor is acceptable to the regulator, and the risk thresholds, are to be confirmed by counsel.

-- ======================================================================
-- 1. Switches and provider choice
-- ======================================================================
insert into public.c2b_feature_flags (key, enabled, description) values
  ('kyb_provider_checks', false, 'Open a provider KYB applicant when a company submits onboarding; provider verdict shown to compliance. Off by default.'),
  ('kyt_screening', false, 'Screen crypto addresses and transactions with the KYT provider; review/blocked results hold the checker until compliance decides. Off by default.')
on conflict (key) do nothing;

create table public.c2b_provider_settings (
  kind text primary key check (kind in ('kyb', 'kyt')),
  provider text not null,
  mode text not null default 'mock' check (mode in ('mock', 'sandbox', 'live')),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check ((kind = 'kyb' and provider in ('mock', 'sumsub')) or (kind = 'kyt' and provider in ('mock', 'chainalysis', 'elliptic')))
);
alter table public.c2b_provider_settings enable row level security;
insert into public.c2b_provider_settings (kind, provider, mode) values ('kyb', 'mock', 'mock'), ('kyt', 'mock', 'mock');
create policy c2b_provider_settings_read on public.c2b_provider_settings for select to authenticated using (public.c2b_is_admin());

create or replace function c2b_private.c2b_provider(p_kind text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select provider from public.c2b_provider_settings where kind = p_kind), 'mock');
$$;

-- ======================================================================
-- 2. KYB cases (provider applicant per company application)
-- ======================================================================
create table public.c2b_kyb_cases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  provider text not null check (provider in ('mock', 'sumsub')),
  applicant_id text not null check (char_length(applicant_id) between 3 and 120),
  external_user_id text not null,
  status text not null default 'created'
    check (status in ('created', 'pending', 'completed', 'on_hold', 'decided')),
  provider_verdict text check (provider_verdict in ('green', 'red', 'retry')),
  reject_labels text[] not null default '{}',
  risk_level text check (risk_level in ('low', 'medium', 'high')),
  level_name text not null default 'basic-kyb-level',
  decision text check (decision in ('approved', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  provider_updated_at timestamptz,
  unique (provider, applicant_id)
);
create index c2b_kyb_cases_company_idx on public.c2b_kyb_cases (company_id, created_at desc);
alter table public.c2b_kyb_cases enable row level security;
-- Staff see the provider verdict. Clients see only their own company status (c2b_companies), not provider details.
create policy c2b_kyb_cases_read on public.c2b_kyb_cases for select to authenticated using (public.c2b_is_admin());

-- Raw inbound provider events (idempotency by provider event id). Not exposed to the API.
create table c2b_private.provider_events (
  provider text not null,
  event_id text not null,
  kind text not null default 'kyb',
  payload jsonb not null,
  signature_ok boolean not null default false,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  result text,
  primary key (provider, event_id)
);

-- ======================================================================
-- 3. KYT screenings (address / transaction), plus the compliance decision on a hit
-- ======================================================================
create table public.c2b_screenings (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('mock', 'chainalysis', 'elliptic')),
  subject_type text not null check (subject_type in ('beneficiary', 'movement', 'request')),
  subject_id uuid not null,
  company_id uuid references public.c2b_companies(id) on delete set null,
  check_type text not null check (check_type in ('address', 'transaction')),
  address text check (char_length(address) <= 200),
  tx_reference text check (char_length(tx_reference) <= 200),
  asset text,
  network text,
  risk_score int not null check (risk_score between 0 and 100),
  risk_level text not null check (risk_level in ('low', 'medium', 'high', 'severe')),
  result text not null check (result in ('clear', 'review', 'blocked')),
  categories text[] not null default '{}',
  external_ref text,
  decision text check (decision in ('cleared', 'confirmed_block')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 1000),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index c2b_screenings_subject_idx on public.c2b_screenings (subject_type, subject_id, created_at desc);
alter table public.c2b_screenings enable row level security;
create policy c2b_screenings_read on public.c2b_screenings for select to authenticated using (public.c2b_is_admin());

-- ======================================================================
-- 4. Mock KYT scoring (same rules as the TypeScript MockKytAdapter)
--    Rules exist only for the sandbox: a substring in the address or tx reference picks the outcome.
-- ======================================================================
create or replace function c2b_private.c2b_mock_kyt(p_address text, p_tx text)
returns table (risk_score int, risk_level text, result text, categories text[])
language plpgsql immutable set search_path = '' as $$
declare v text := lower(coalesce(p_address, '') || ' ' || coalesce(p_tx, ''));
begin
  if v ~ '(blocked|sanction)' then
    return query select 95, 'severe', 'blocked', array['sanctions'];
  elsif v ~ '(risky|review|mixer)' then
    return query select 62, 'high', 'review', array['mixer'];
  else
    return query select 8, 'low', 'clear', '{}'::text[];
  end if;
end $$;

-- Records one screening and returns it. p_provider 'mock' computes the result locally;
-- other providers pass their normalised result in p_result (from the edge adapter).
create or replace function c2b_private.c2b_record_screening(
  p_subject_type text, p_subject_id uuid, p_company uuid, p_check_type text,
  p_address text, p_tx text, p_asset text, p_network text,
  p_provider text default null, p_risk_score int default null, p_risk_level text default null,
  p_result text default null, p_categories text[] default null, p_external_ref text default null
) returns public.c2b_screenings
language plpgsql security definer set search_path = '' as $$
declare s public.c2b_screenings; v_provider text := coalesce(p_provider, c2b_private.c2b_provider('kyt')); m record;
begin
  if p_result is null then
    if v_provider <> 'mock' then
      raise exception 'Provider % results must come from the edge adapter', v_provider using errcode = '22023';
    end if;
    select * into m from c2b_private.c2b_mock_kyt(p_address, p_tx);
    p_risk_score := m.risk_score; p_risk_level := m.risk_level; p_result := m.result; p_categories := m.categories;
  end if;
  insert into public.c2b_screenings (provider, subject_type, subject_id, company_id, check_type, address, tx_reference, asset, network,
                                     risk_score, risk_level, result, categories, external_ref, created_by)
  values (v_provider, p_subject_type, p_subject_id, p_company, p_check_type, left(p_address, 200), left(p_tx, 200), p_asset, p_network,
          p_risk_score, p_risk_level, p_result, coalesce(p_categories, '{}'),
          coalesce(p_external_ref, case when v_provider = 'mock' then 'mock-kyt-' || substr(md5(gen_random_uuid()::text), 1, 12) end), auth.uid())
  returning * into s;
  perform c2b_private.c2b_audit('screening.recorded', 'screening', s.id, p_company,
    jsonb_build_object('provider', s.provider, 'subject', p_subject_type, 'subject_id', p_subject_id, 'check', p_check_type,
                       'result', s.result, 'risk_score', s.risk_score));
  return s;
end $$;

-- Latest screening per subject; true when it holds the checker (review/blocked and not cleared by compliance).
create or replace function c2b_private.c2b_screening_blocks(p_subject_type text, p_subject_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select s.result in ('review', 'blocked') and s.decision is distinct from 'cleared'
      from public.c2b_screenings s
     where s.subject_type = p_subject_type and s.subject_id = p_subject_id
     order by s.created_at desc limit 1), false);
$$;

-- Movement summary column kept in sync (existing check in mp_admin_confirm_movement uses it).
create or replace function c2b_private.c2b_screening_sync_movement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.subject_type = 'movement' then
    update public.mp_movements
       set kyt_status = case
         when new.decision = 'cleared' then 'clear'
         when new.result = 'clear' then 'clear'
         else 'flagged' end
     where id = new.subject_id;
  end if;
  return new;
end $$;
create trigger c2b_screenings_sync_movement after insert or update of decision on public.c2b_screenings
  for each row execute function c2b_private.c2b_screening_sync_movement();

-- ======================================================================
-- 5. Automatic screening points (only while the kyt_screening flag is on)
-- ======================================================================
-- Wallet added by a client: screen the address.
create or replace function c2b_private.c2b_screen_beneficiary_ins() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'wallet' and public.c2b_feature_enabled('kyt_screening') then
    perform c2b_private.c2b_record_screening('beneficiary', new.id, new.company_id, 'address', new.address, null, null, new.network);
  end if;
  return new;
end $$;
create trigger c2b_beneficiaries_screen after insert on public.c2b_beneficiaries
  for each row execute function c2b_private.c2b_screen_beneficiary_ins();

-- Marketplace movement recorded by the maker: screen the counterparty address and the transaction.
create or replace function c2b_private.c2b_screen_movement_ins() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades;
begin
  if public.c2b_feature_enabled('kyt_screening') then
    select * into t from public.mp_trades where id = new.trade_id;
    perform c2b_private.c2b_record_screening('movement', new.id, t.seller_company_id, 'transaction', new.address, new.tx_reference, new.asset, t.network);
  end if;
  return new;
end $$;
create trigger mp_movements_screen after insert on public.mp_movements
  for each row execute function c2b_private.c2b_screen_movement_ins();

-- Desk execution recorded by the maker: screen the destination (wallet) and the tx reference.
create or replace function c2b_private.c2b_screen_request_exec() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'awaiting_confirmation' and old.status is distinct from new.status and public.c2b_feature_enabled('kyt_screening') then
    perform c2b_private.c2b_record_screening('request', new.id, new.company_id, 'transaction', new.destination, new.tx_reference, new.asset, new.network);
  end if;
  return new;
end $$;
create trigger c2b_requests_screen after update of status on public.c2b_requests
  for each row execute function c2b_private.c2b_screen_request_exec();

-- ======================================================================
-- 6. Checker gates: a screening hit holds confirmation until compliance decides
-- ======================================================================
create or replace function public.mp_admin_confirm_movement(p_movement uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.mp_movements; t public.mp_trades;
begin
  perform c2b_private.c2b_require_staff(case when p_approve then array['compliance', 'admin'] else array['ops', 'compliance', 'admin'] end);
  select * into m from public.mp_movements where id = p_movement for update;
  if m.id is null or m.status <> 'prepared' then raise exception 'Nothing to confirm'; end if;
  select * into t from public.mp_trades where id = m.trade_id for update;
  if not p_approve then
    if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give a reason'; end if;
    update public.mp_movements set status = 'voided', void_reason = trim(p_reason), confirmed_by = null where id = m.id;
    if m.purpose = 'release' and t.status = 'release_prepared' then
      update public.mp_trades set status = 'payment_confirmed', version = version + 1, updated_at = now() where id = t.id;
    end if;
    perform c2b_private.c2b_audit('mp_movement.voided', 'mp_movement', m.id, t.seller_company_id, jsonb_build_object('reason', trim(p_reason)));
    return;
  end if;
  if m.prepared_by = auth.uid() then raise exception 'A different staff member must confirm' using errcode = '42501'; end if;
  if m.kyt_status = 'flagged' or c2b_private.c2b_screening_blocks('movement', m.id) then
    raise exception 'Screening flagged this movement: compliance must record a screening decision first' using errcode = '42501';
  end if;
  update public.mp_movements set status = 'confirmed', confirmed_by = auth.uid(), confirmed_at = now() where id = m.id;
  if m.purpose = 'escrow_in' then
    perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'escrow_funded');
    update public.mp_trades set status = 'escrow_funded', version = version + 1, updated_at = now() where id = t.id;
    perform c2b_private.c2b_notify('client', t.buyer_company_id, 'mp_trade.escrow_funded', 'Deposit confirmed: pay now (' || t.ref || ')',
      'The seller deposit is confirmed. Pay ' || (t.buyer_instructions->>'pay_fiat') || ' ' || t.fiat || ' by bank transfer before the deadline.', t.id);
  elsif m.purpose = 'release' then
    perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'completed');
    update public.mp_trades set status = 'completed', version = version + 1, updated_at = now() where id = t.id;
    perform c2b_private.c2b_notify('client', t.buyer_company_id, 'mp_trade.completed', 'Trade completed: ' || t.ref, 'The crypto was released to your wallet.', t.id);
    perform c2b_private.c2b_notify('client', t.seller_company_id, 'mp_trade.completed', 'Trade completed: ' || t.ref, 'The trade is complete.', t.id);
  elsif m.purpose = 'refund' then
    perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'cancelled');
    update public.mp_trades set status = 'cancelled', version = version + 1, updated_at = now() where id = t.id;
  end if;
  perform c2b_private.c2b_audit('mp_movement.confirmed', 'mp_movement', m.id, t.seller_company_id, jsonb_build_object('trade', t.ref, 'purpose', m.purpose));
end $$;

create or replace function public.c2b_admin_confirm_execution(p_request uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'awaiting_confirmation' then raise exception 'Nothing to confirm'; end if;
  if r.prepared_by = auth.uid() then raise exception 'A second admin must confirm this execution' using errcode = '42501'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if p_approve then
    if c2b_private.c2b_screening_blocks('request', r.id) then
      raise exception 'Screening flagged this request: compliance must record a screening decision first' using errcode = '42501';
    end if;
    update public.c2b_requests set status = 'executed', confirmed_by = auth.uid(), confirmed_at = now(), updated_at = now() where id = r.id;
    perform c2b_private.c2b_audit('request.executed', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'tx_reference', r.tx_reference, 'prepared_by', r.prepared_by));
    perform c2b_private.c2b_notify('client', r.company_id, 'request.executed', 'Request ' || r.ref || ' executed',
      'Your request was executed. Reference: ' || r.tx_reference || '. Details are in the cabinet under History.', r.id);
  else
    if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Say why the execution is sent back'; end if;
    update public.c2b_requests set status = 'accepted', tx_reference = null, execution_note = null,
           prepared_by = null, prepared_at = null, updated_at = now() where id = r.id;
    perform c2b_private.c2b_audit('request.execution_returned', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'reason', p_reason, 'tx_reference', r.tx_reference));
  end if;
end $$;

-- Beneficiary approval: a wallet with a screening hit cannot be approved until compliance clears the screening.
create or replace function public.c2b_admin_review_beneficiary(p_beneficiary uuid, p_decision text, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.c2b_beneficiaries;
begin
  perform c2b_private.c2b_require_admin();
  select * into b from public.c2b_beneficiaries where id = p_beneficiary for update;
  if b.id is null then raise exception 'Beneficiary not found'; end if;
  if public.c2b_owns_company(b.company_id::text) or b.created_by = auth.uid() then raise exception 'You cannot review your own beneficiary' using errcode = '42501'; end if;
  if b.status <> 'pending' then raise exception 'Only pending beneficiaries can be reviewed'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected'; end if;
  if p_decision = 'rejected' and char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the client a reason (at least 5 characters)'; end if;
  if p_decision = 'approved' and c2b_private.c2b_screening_blocks('beneficiary', b.id) then
    raise exception 'Screening flagged this wallet: compliance must record a screening decision first' using errcode = '42501';
  end if;
  update public.c2b_beneficiaries set status = p_decision, review_reason = nullif(trim(coalesce(p_reason, '')), ''), reviewed_by = auth.uid(), reviewed_at = now() where id = b.id;
  perform c2b_private.c2b_audit('beneficiary.' || p_decision, 'beneficiary', b.id, b.company_id, jsonb_build_object('label', b.label, 'reason', p_reason));
  perform c2b_private.c2b_notify('client', b.company_id, 'beneficiary.' || p_decision,
    case when p_decision = 'approved' then 'Beneficiary approved: ' || b.label else 'Beneficiary not approved: ' || b.label end,
    case when p_decision = 'approved' then 'You can now use "' || b.label || '" in requests.' else 'Reason: ' || coalesce(p_reason, '') || '. Add corrected details as a new beneficiary.' end, b.id);
end $$;

-- Compliance decision on a screening hit (compliance or admin).
create or replace function public.c2b_admin_decide_screening(p_screening uuid, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.c2b_screenings;
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  if p_decision not in ('cleared', 'confirmed_block') then raise exception 'Decision must be cleared or confirmed_block'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'Write the reason for the decision (at least 5 characters)'; end if;
  select * into s from public.c2b_screenings where id = p_screening for update;
  if s.id is null then raise exception 'Screening not found'; end if;
  if s.decision is not null then raise exception 'This screening already has a decision'; end if;
  update public.c2b_screenings set decision = p_decision, decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = s.id;
  perform c2b_private.c2b_audit('screening.' || p_decision, 'screening', s.id, s.company_id,
    jsonb_build_object('subject', s.subject_type, 'subject_id', s.subject_id, 'result', s.result, 'note', trim(p_note)));
end $$;

-- Staff re-screen (mock result computed here; real providers go through the edge adapter).
create or replace function public.c2b_admin_rescreen(p_subject_type text, p_subject_id uuid) returns public.c2b_screenings
language plpgsql security definer set search_path = '' as $$
declare s public.c2b_screenings; b public.c2b_beneficiaries; m public.mp_movements; r public.c2b_requests; t public.mp_trades;
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  if p_subject_type = 'beneficiary' then
    select * into b from public.c2b_beneficiaries where id = p_subject_id;
    if b.id is null or b.kind <> 'wallet' then raise exception 'Only wallets can be screened'; end if;
    s := c2b_private.c2b_record_screening('beneficiary', b.id, b.company_id, 'address', b.address, null, null, b.network);
  elsif p_subject_type = 'movement' then
    select * into m from public.mp_movements where id = p_subject_id;
    if m.id is null then raise exception 'Movement not found'; end if;
    select * into t from public.mp_trades where id = m.trade_id;
    s := c2b_private.c2b_record_screening('movement', m.id, t.seller_company_id, 'transaction', m.address, m.tx_reference, m.asset, t.network);
  elsif p_subject_type = 'request' then
    select * into r from public.c2b_requests where id = p_subject_id;
    if r.id is null then raise exception 'Request not found'; end if;
    s := c2b_private.c2b_record_screening('request', r.id, r.company_id, 'transaction', r.destination, r.tx_reference, r.asset, r.network);
  else
    raise exception 'Unknown subject';
  end if;
  return s;
end $$;

-- ======================================================================
-- 7. KYB provider cases
-- ======================================================================
-- Opens an applicant for a submitted company (idempotent per open case).
create or replace function c2b_private.c2b_kyb_open_case(p_company uuid) returns public.c2b_kyb_cases
language plpgsql security definer set search_path = '' as $$
declare k public.c2b_kyb_cases; v_provider text := c2b_private.c2b_provider('kyb');
begin
  select * into k from public.c2b_kyb_cases where company_id = p_company and status <> 'decided' order by created_at desc limit 1;
  if k.id is not null then return k; end if;
  insert into public.c2b_kyb_cases (company_id, provider, applicant_id, external_user_id, status)
  values (p_company, v_provider,
          case when v_provider = 'mock' then 'mock-applicant-' else v_provider || '-pending-' end || substr(md5(gen_random_uuid()::text), 1, 16),
          p_company::text, 'pending')
  returning * into k;
  perform c2b_private.c2b_audit('kyb_case.opened', 'kyb_case', k.id, p_company, jsonb_build_object('provider', v_provider, 'applicant_id', k.applicant_id));
  return k;
end $$;

create or replace function c2b_private.c2b_kyb_on_company_submit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'submitted' and old.status is distinct from 'submitted' and public.c2b_feature_enabled('kyb_provider_checks') then
    perform c2b_private.c2b_kyb_open_case(new.id);
  end if;
  return new;
end $$;
create trigger c2b_companies_kyb_case after update of status on public.c2b_companies
  for each row execute function c2b_private.c2b_kyb_on_company_submit();

-- Mirror the human compliance decision on the company into the provider case (the decision stays human, ADR 0006).
create or replace function c2b_private.c2b_kyb_on_company_decision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('approved', 'rejected') and old.status = 'submitted' then
    update public.c2b_kyb_cases set status = 'decided', decision = new.status, decided_by = new.reviewed_by, decided_at = now(), updated_at = now()
     where company_id = new.id and status <> 'decided';
  end if;
  return new;
end $$;
create trigger c2b_companies_kyb_decision after update of status on public.c2b_companies
  for each row execute function c2b_private.c2b_kyb_on_company_decision();

-- Applies a normalised provider status (from a signed webhook or a provider API re-fetch).
-- Service role / postgres only. Idempotent on (provider, event_id).
create or replace function c2b_private.c2b_kyb_apply_provider_event(
  p_provider text, p_event_id text, p_applicant_id text, p_status text, p_verdict text,
  p_labels text[] default '{}', p_payload jsonb default '{}'::jsonb, p_signature_ok boolean default true
) returns text
language plpgsql security definer set search_path = '' as $$
declare k public.c2b_kyb_cases; v_rows int;
begin
  insert into c2b_private.provider_events (provider, event_id, kind, payload, signature_ok)
  values (p_provider, p_event_id, 'kyb', coalesce(p_payload, '{}'::jsonb), p_signature_ok)
  on conflict (provider, event_id) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return 'duplicate'; end if;
  if p_status not in ('created', 'pending', 'completed', 'on_hold') then raise exception 'Unknown provider status %', p_status; end if;
  if p_verdict is not null and p_verdict not in ('green', 'red', 'retry') then raise exception 'Unknown verdict %', p_verdict; end if;
  select * into k from public.c2b_kyb_cases where provider = p_provider and applicant_id = p_applicant_id for update;
  if k.id is null then
    update c2b_private.provider_events set processed_at = now(), result = 'unknown_applicant' where provider = p_provider and event_id = p_event_id;
    return 'unknown_applicant';
  end if;
  update public.c2b_kyb_cases
     set status = case when status = 'decided' then status else p_status end,
         provider_verdict = coalesce(p_verdict, provider_verdict),
         reject_labels = coalesce(p_labels, '{}'),
         risk_level = case coalesce(p_verdict, provider_verdict) when 'green' then 'low' when 'retry' then 'medium' when 'red' then 'high' end,
         provider_updated_at = now(), updated_at = now()
   where id = k.id;
  update c2b_private.provider_events set processed_at = now(), result = 'applied' where provider = p_provider and event_id = p_event_id;
  perform c2b_private.c2b_audit('kyb_case.provider_update', 'kyb_case', k.id, k.company_id,
    jsonb_build_object('provider', p_provider, 'event_id', p_event_id, 'status', p_status, 'verdict', p_verdict));
  return 'applied';
end $$;

-- Staff: open / re-open a provider case by hand (e.g. companies submitted before the switch was turned on).
create or replace function public.c2b_admin_kyb_open_case(p_company uuid) returns public.c2b_kyb_cases
language plpgsql security definer set search_path = '' as $$
declare c public.c2b_companies;
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  select * into c from public.c2b_companies where id = p_company;
  if c.id is null then raise exception 'Company not found'; end if;
  if c.status <> 'submitted' then raise exception 'A provider case can be opened only for a submitted application'; end if;
  return c2b_private.c2b_kyb_open_case(p_company);
end $$;

-- ======================================================================
-- 8. Edge rate limiting (public endpoints), keyed by a hash of the caller IP
-- ======================================================================
create table c2b_private.edge_rate_hits (
  id bigint generated always as identity primary key,
  bucket text not null,
  subject text not null,
  at timestamptz not null default now()
);
create index edge_rate_hits_lookup on c2b_private.edge_rate_hits (bucket, subject, at desc);

create or replace function c2b_private.edge_rate_limit(p_bucket text, p_subject text, p_max int, p_window interval) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from c2b_private.edge_rate_hits h
       where h.bucket = p_bucket and h.subject = p_subject and h.at > now() - p_window) >= p_max then
    return false;
  end if;
  insert into c2b_private.edge_rate_hits (bucket, subject) values (p_bucket, p_subject);
  if random() < 0.02 then delete from c2b_private.edge_rate_hits where at < now() - interval '1 day'; end if;
  return true;
end $$;

-- ======================================================================
-- 9. Privileges
-- ======================================================================
revoke all on public.c2b_kyb_cases, public.c2b_screenings, public.c2b_provider_settings from public, anon, authenticated;
grant select on public.c2b_kyb_cases, public.c2b_screenings, public.c2b_provider_settings to authenticated;
grant select on public.c2b_kyb_cases, public.c2b_screenings, public.c2b_provider_settings to service_role;
revoke all on all functions in schema c2b_private from public, anon, authenticated;
grant execute on function c2b_private.edge_rate_limit(text, text, int, interval),
  c2b_private.c2b_kyb_apply_provider_event(text, text, text, text, text, text[], jsonb, boolean) to postgres, service_role;
revoke execute on function public.c2b_admin_decide_screening(uuid, text, text), public.c2b_admin_rescreen(text, uuid),
  public.c2b_admin_kyb_open_case(uuid) from public, anon;
grant execute on function public.c2b_admin_decide_screening(uuid, text, text), public.c2b_admin_rescreen(text, uuid),
  public.c2b_admin_kyb_open_case(uuid) to authenticated;

-- Defence in depth: RLS on the new private tables (no policies: only the owner / definer functions reach them).
alter table c2b_private.provider_events enable row level security;
alter table c2b_private.edge_rate_hits enable row level security;
