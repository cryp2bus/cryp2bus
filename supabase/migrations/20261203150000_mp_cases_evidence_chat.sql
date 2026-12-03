-- Phase 4 (ADR 0011, 0013, 0016): marketplace disputes with two-person resolution, evidence files and trade chat.
-- Outcomes: release_to_buyer (staff then record the release, maker-checker), refund_to_seller (staff record
-- the refund), cancel_unfunded (no deposit was ever confirmed: the trade is cancelled at once).

create sequence public.mp_case_seq;
create table public.mp_cases (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('CASE-' || lpad(nextval('public.mp_case_seq')::text, 5, '0')),
  trade_id uuid not null references public.mp_trades(id) on delete restrict,
  opened_by uuid references auth.users(id) on delete set null,
  opened_company_id uuid references public.c2b_companies(id) on delete set null,
  reason text not null check (char_length(reason) between 10 and 4000),
  status text not null default 'open' check (status in ('open', 'resolution_proposed', 'resolved')),
  proposed_outcome text check (proposed_outcome in ('release_to_buyer', 'refund_to_seller', 'cancel_unfunded')),
  proposed_note text check (char_length(proposed_note) <= 4000),
  proposed_by uuid, proposed_at timestamptz,
  outcome text check (outcome in ('release_to_buyer', 'refund_to_seller', 'cancel_unfunded')),
  resolution_note text check (char_length(resolution_note) <= 4000),
  resolved_by uuid, resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index mp_cases_one_active on public.mp_cases (trade_id) where status in ('open', 'resolution_proposed');

create table public.mp_case_evidence (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.mp_cases(id) on delete cascade,
  trade_id uuid not null references public.mp_trades(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_side text not null check (author_side in ('seller', 'buyer', 'operator')),
  note text not null default '' check (char_length(note) <= 2000),
  storage_path text check (storage_path like trade_id::text || '/%'),
  file_name text check (char_length(file_name) <= 200),
  mime_type text check (mime_type in ('application/pdf', 'image/png', 'image/jpeg')),
  size_bytes bigint check (size_bytes > 0 and size_bytes <= 10485760),
  created_at timestamptz not null default now(),
  check (storage_path is not null or char_length(note) >= 3)
);

create table public.mp_messages (
  id uuid primary key default gen_random_uuid(),
  trade_id uuid not null references public.mp_trades(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_side text not null check (author_side in ('seller', 'buyer', 'operator')),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index mp_messages_trade_idx on public.mp_messages (trade_id, created_at);

alter table public.mp_cases enable row level security;
alter table public.mp_case_evidence enable row level security;
alter table public.mp_messages enable row level security;

create or replace function public.mp_is_party(p_trade uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.mp_trades t where t.id = p_trade and public.mp_my_company() in (t.seller_company_id, t.buyer_company_id));
$$;
create policy mp_cases_read on public.mp_cases for select to authenticated using (public.c2b_is_admin() or public.mp_is_party(trade_id));
create policy mp_case_evidence_read on public.mp_case_evidence for select to authenticated using (public.c2b_is_admin() or public.mp_is_party(trade_id));
create policy mp_messages_read on public.mp_messages for select to authenticated using (public.c2b_is_admin() or public.mp_is_party(trade_id));

insert into public.c2b_state_transitions (entity, from_status, to_status, actor_kinds, description) values
  ('mp_case', 'open', 'resolution_proposed', '{compliance,admin}', 'First staff member proposes an outcome'),
  ('mp_case', 'resolution_proposed', 'open', '{compliance,admin}', 'Second staff member sends the proposal back'),
  ('mp_case', 'resolution_proposed', 'resolved', '{compliance,admin}', 'Second staff member (different person) approves');
create trigger mp_cases_status_guard before update of status on public.mp_cases
  for each row execute function c2b_private.c2b_status_guard('mp_case');

-- Evidence files: private bucket, folder = trade id. Parties and staff upload; reads through signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mp-evidence', 'mp-evidence', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;
create policy mp_evidence_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'mp-evidence' and public.c2b_aal_ok()
  and (public.c2b_is_admin() or public.mp_is_party(((storage.foldername(name))[1])::uuid)));
create policy mp_evidence_read on storage.objects for select to authenticated using (
  bucket_id = 'mp-evidence' and public.c2b_aal_ok()
  and (public.c2b_is_admin() or public.mp_is_party(((storage.foldername(name))[1])::uuid)));

create or replace function c2b_private.mp_side(t public.mp_trades) returns text
language sql stable security definer set search_path = '' as $$
  select case when c2b_private.c2b_staff_has(array['ops', 'compliance', 'admin']) then 'operator'
              when public.mp_my_company() = t.seller_company_id then 'seller'
              when public.mp_my_company() = t.buyer_company_id then 'buyer' end;
$$;

-- Dispute now opens a case (replaces the Phase 3 version).
create or replace function public.mp_open_trade_dispute(p_trade uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades; v_company uuid; v_case uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  select * into t from public.mp_trades where id = p_trade for update;
  if t.id is null or v_company not in (t.seller_company_id, t.buyer_company_id) then raise exception 'Trade not found' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Describe the problem (at least 10 characters)'; end if;
  perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'disputed');
  perform set_config('c2b.transition_note', left(trim(p_reason), 500), true);
  update public.mp_trades set status = 'disputed', dispute_reason = trim(p_reason), version = version + 1, updated_at = now() where id = t.id;
  insert into public.mp_cases (trade_id, opened_by, opened_company_id, reason) values (t.id, auth.uid(), v_company, trim(p_reason)) returning id into v_case;
  perform c2b_private.c2b_audit('mp_case.opened', 'mp_case', v_case, v_company, jsonb_build_object('trade', t.ref, 'reason', trim(p_reason)));
  perform c2b_private.c2b_notify('admins', v_company, 'mp_case.opened', 'Dispute on ' || t.ref, 'A party opened a dispute. Assign and review the case.', v_case);
  perform c2b_private.c2b_notify('client', case when v_company = t.seller_company_id then t.buyer_company_id else t.seller_company_id end,
    'mp_case.opened', 'Dispute opened on ' || t.ref, 'The other party opened a dispute. Add your evidence in the trade room.', v_case);
end $$;

create or replace function public.mp_add_evidence(p_case uuid, p_note text, p_path text default null, p_file_name text default null,
  p_mime text default null, p_size bigint default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.mp_cases; t public.mp_trades; v_side text; v_id uuid;
begin
  perform c2b_private.mp_require_enabled();
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into c from public.mp_cases where id = p_case;
  if c.id is null then raise exception 'Case not found'; end if;
  select * into t from public.mp_trades where id = c.trade_id;
  v_side := c2b_private.mp_side(t);
  if v_side is null then raise exception 'Case not found' using errcode = '42501'; end if;
  if v_side <> 'operator' and not public.c2b_member_can(public.mp_my_company(), array['admin', 'trader']) then
    raise exception 'Viewers cannot add evidence' using errcode = '42501';
  end if;
  if c.status = 'resolved' then raise exception 'The case is closed'; end if;
  perform c2b_private.c2b_hit('mp_add_evidence', 30, interval '1 hour');
  if p_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'mp-evidence' and o.name = p_path) then
    raise exception 'Upload the file first';
  end if;
  insert into public.mp_case_evidence (case_id, trade_id, author_id, author_side, note, storage_path, file_name, mime_type, size_bytes)
  values (c.id, t.id, auth.uid(), v_side, coalesce(trim(p_note), ''), p_path, p_file_name, p_mime, p_size) returning id into v_id;
  perform c2b_private.c2b_audit('mp_case.evidence', 'mp_case', c.id, public.mp_my_company(), jsonb_build_object('file', p_file_name));
  return v_id;
end $$;

create or replace function public.mp_post_trade_message(p_trade uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades; v_side text; v_id uuid; v_other uuid;
begin
  perform c2b_private.mp_require_enabled();
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  select * into t from public.mp_trades where id = p_trade;
  if t.id is null then raise exception 'Trade not found'; end if;
  v_side := c2b_private.mp_side(t);
  if v_side is null then raise exception 'Trade not found' using errcode = '42501'; end if;
  if v_side <> 'operator' and not public.c2b_member_can(public.mp_my_company(), array['admin', 'trader']) then
    raise exception 'Viewers can read but not write' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Write a message'; end if;
  perform c2b_private.c2b_hit('mp_post_trade_message', 60, interval '1 hour');
  insert into public.mp_messages (trade_id, author_id, author_side, body) values (t.id, auth.uid(), v_side, left(trim(p_body), 4000)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.mp_admin_propose_case_resolution(p_case uuid, p_outcome text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.mp_cases;
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  select * into c from public.mp_cases where id = p_case for update;
  if c.id is null then raise exception 'Case not found'; end if;
  if p_outcome not in ('release_to_buyer', 'refund_to_seller', 'cancel_unfunded') then raise exception 'Choose an outcome'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 10 then raise exception 'Explain the decision (at least 10 characters)'; end if;
  if p_outcome = 'cancel_unfunded' and exists (select 1 from public.mp_movements m where m.trade_id = c.trade_id and m.purpose = 'escrow_in' and m.status = 'confirmed') then
    raise exception 'The deposit was confirmed: choose release or refund';
  end if;
  if p_outcome <> 'cancel_unfunded' and not exists (select 1 from public.mp_movements m where m.trade_id = c.trade_id and m.purpose = 'escrow_in' and m.status = 'confirmed') then
    raise exception 'No deposit was confirmed: the only outcome is cancel_unfunded';
  end if;
  perform c2b_private.c2b_assert_transition('mp_case', c.status, 'resolution_proposed');
  update public.mp_cases set status = 'resolution_proposed', proposed_outcome = p_outcome, proposed_note = trim(p_note),
         proposed_by = auth.uid(), proposed_at = now(), updated_at = now() where id = c.id;
  perform c2b_private.c2b_audit('mp_case.proposed', 'mp_case', c.id, c.opened_company_id, jsonb_build_object('outcome', p_outcome));
  perform c2b_private.c2b_notify('admins', c.opened_company_id, 'mp_case.proposed', 'Second approver needed: ' || c.ref,
    'A resolution was proposed and needs approval by another staff member.', c.id);
end $$;

create or replace function public.mp_admin_decide_case_resolution(p_case uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.mp_cases; t public.mp_trades;
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  select * into c from public.mp_cases where id = p_case for update;
  if c.id is null or c.status <> 'resolution_proposed' then raise exception 'There is no proposed resolution'; end if;
  if c.proposed_by = auth.uid() then raise exception 'A different staff member must decide' using errcode = '42501'; end if;
  select * into t from public.mp_trades where id = c.trade_id for update;
  if not p_approve then
    if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give a reason'; end if;
    update public.mp_cases set status = 'open', proposed_outcome = null, proposed_note = null, proposed_by = null, proposed_at = null, updated_at = now() where id = c.id;
    perform c2b_private.c2b_audit('mp_case.returned', 'mp_case', c.id, c.opened_company_id, jsonb_build_object('reason', trim(p_reason)));
    return;
  end if;
  update public.mp_cases set status = 'resolved', outcome = c.proposed_outcome, resolution_note = c.proposed_note,
         resolved_by = auth.uid(), resolved_at = now(), updated_at = now() where id = c.id;
  if c.proposed_outcome = 'cancel_unfunded' then
    perform set_config('c2b.transition_note', 'case ' || c.ref || ': cancelled, no deposit', true);
    update public.mp_trades set status = 'cancelled', version = version + 1, updated_at = now() where id = t.id;
  end if;
  perform c2b_private.c2b_audit('mp_case.resolved', 'mp_case', c.id, c.opened_company_id, jsonb_build_object('outcome', c.proposed_outcome));
  perform c2b_private.c2b_notify('client', t.seller_company_id, 'mp_case.resolved', 'Dispute decided: ' || t.ref, 'Decision: ' || replace(c.proposed_outcome, '_', ' ') || '. ' || c.proposed_note, c.id);
  perform c2b_private.c2b_notify('client', t.buyer_company_id, 'mp_case.resolved', 'Dispute decided: ' || t.ref, 'Decision: ' || replace(c.proposed_outcome, '_', ' ') || '. ' || c.proposed_note, c.id);
end $$;

-- Movements: after a resolved case the release / refund is recorded from 'disputed' (maker-checker unchanged).
create or replace function public.mp_admin_prepare_movement(p_trade uuid, p_purpose text, p_tx_reference text, p_note text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades; v_id uuid; v_amount numeric; v_address text; v_outcome text;
begin
  perform c2b_private.c2b_require_staff(array['ops', 'admin']);
  select * into t from public.mp_trades where id = p_trade for update;
  if t.id is null then raise exception 'Trade not found'; end if;
  if char_length(trim(coalesce(p_tx_reference, ''))) < 4 then raise exception 'Enter the transaction reference'; end if;
  if t.status = 'disputed' then
    select outcome into v_outcome from public.mp_cases where trade_id = t.id and status = 'resolved' order by resolved_at desc limit 1;
    if v_outcome is null then raise exception 'Resolve the dispute first (two staff members)'; end if;
    if (v_outcome = 'release_to_buyer' and p_purpose <> 'release') or (v_outcome = 'refund_to_seller' and p_purpose <> 'refund') then
      raise exception 'The decided outcome is %', replace(v_outcome, '_', ' ');
    end if;
  end if;
  if p_purpose = 'escrow_in' then
    if t.status <> 'activated' then raise exception 'The deposit can be recorded only for an activated trade'; end if;
    v_amount := t.escrow_reserve; v_address := coalesce(t.seller_instructions->>'deposit_address', '');
  elsif p_purpose = 'release' then
    if t.status <> 'disputed' then perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'release_prepared'); end if;
    v_amount := t.buyer_net_settlement; v_address := t.buyer_instructions->>'receive_address';
  elsif p_purpose = 'refund' then
    if t.status not in ('escrow_funded', 'disputed') then raise exception 'A refund is possible only after funding'; end if;
    v_amount := t.escrow_reserve; v_address := 'seller refund address (see case)';
  else
    raise exception 'Purpose must be escrow_in, release or refund';
  end if;
  insert into public.mp_movements (trade_id, purpose, asset, amount, address, tx_reference, note, prepared_by)
  values (t.id, p_purpose, t.asset, v_amount, left(v_address, 200), trim(p_tx_reference), coalesce(trim(p_note), ''), auth.uid())
  returning id into v_id;
  if p_purpose = 'release' and t.status <> 'disputed' then
    update public.mp_trades set status = 'release_prepared', version = version + 1, updated_at = now() where id = t.id;
  end if;
  perform c2b_private.c2b_audit('mp_movement.prepared', 'mp_movement', v_id, t.seller_company_id,
    jsonb_build_object('trade', t.ref, 'purpose', p_purpose, 'amount', v_amount, 'tx', trim(p_tx_reference)));
  perform c2b_private.c2b_notify('admins', t.seller_company_id, 'mp_movement.prepared', 'Second staff member needed: ' || t.ref,
    'A ' || p_purpose || ' movement was recorded and waits for confirmation by another staff member.', v_id);
  return v_id;
exception when unique_violation then
  raise exception 'This movement is already recorded';
end $$;

revoke all on all functions in schema c2b_private from public, anon, authenticated;
revoke all on public.mp_cases, public.mp_case_evidence, public.mp_messages from public, anon, authenticated;
grant select on public.mp_cases, public.mp_case_evidence, public.mp_messages to authenticated;
revoke all on sequence public.mp_case_seq from public, anon, authenticated;
revoke execute on function public.mp_is_party(uuid), public.mp_add_evidence(uuid, text, text, text, text, bigint), public.mp_post_trade_message(uuid, text),
  public.mp_admin_propose_case_resolution(uuid, text, text), public.mp_admin_decide_case_resolution(uuid, boolean, text) from public, anon;
grant execute on function public.mp_is_party(uuid), public.mp_add_evidence(uuid, text, text, text, text, bigint), public.mp_post_trade_message(uuid, text),
  public.mp_admin_propose_case_resolution(uuid, text, text), public.mp_admin_decide_case_resolution(uuid, boolean, text) to authenticated;
