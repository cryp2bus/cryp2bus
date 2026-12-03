-- Phase 3 (ADR 0011, 0013, 0015, 0016): B2B marketplace core with manual settlement.
-- Behind feature flag 'marketplace_enabled' (OFF by default; switched on only in TEST).
-- Fiat moves bank-to-bank between the parties. The crypto leg goes through an operator wallet and is
-- recorded by staff with maker-checker (mp_movements). Whether the operator may hold the crypto leg
-- (escrow model) is to be confirmed by counsel; until then the flag stays off in PROD.

-- ======================================================================
-- 0. Feature flags
-- ======================================================================
create table public.c2b_feature_flags (
  key text primary key check (key ~ '^[a-z_]{3,60}$'),
  enabled boolean not null default false,
  description text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.c2b_feature_flags enable row level security;
create policy c2b_feature_flags_read on public.c2b_feature_flags for select to authenticated using (true);
insert into public.c2b_feature_flags (key, enabled, description) values
  ('marketplace_enabled', false, 'B2B marketplace (orders, offers, trades). Off in PROD until counsel confirms the escrow model.')
on conflict (key) do nothing;

create or replace function public.c2b_feature_enabled(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.c2b_feature_flags where key = p_key), false);
$$;

create or replace function c2b_private.mp_require_enabled() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.c2b_feature_enabled('marketplace_enabled') then
    raise exception 'The marketplace is not available' using errcode = '42501';
  end if;
end $$;

-- Two admins needed to switch a flag: one proposes, another applies (same four-eyes rule as fees).
create table public.c2b_feature_flag_changes (
  id uuid primary key default gen_random_uuid(),
  key text not null references public.c2b_feature_flags(key),
  enabled boolean not null,
  reason text not null check (char_length(reason) between 5 and 500),
  status text not null default 'pending' check (status in ('pending', 'applied', 'rejected')),
  proposed_by uuid not null, proposed_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz
);
alter table public.c2b_feature_flag_changes enable row level security;
create policy c2b_feature_flag_changes_read on public.c2b_feature_flag_changes for select to authenticated using (public.c2b_is_admin());

create or replace function public.c2b_admin_propose_flag(p_key text, p_enabled boolean, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform c2b_private.c2b_require_staff(array['admin']);
  if not exists (select 1 from public.c2b_feature_flags where key = p_key) then raise exception 'Unknown flag'; end if;
  insert into public.c2b_feature_flag_changes (key, enabled, reason, proposed_by) values (p_key, p_enabled, trim(p_reason), auth.uid()) returning id into v;
  perform c2b_private.c2b_audit('flag.proposed', 'feature_flag', v, null, jsonb_build_object('key', p_key, 'enabled', p_enabled, 'reason', p_reason));
  return v;
end $$;

create or replace function public.c2b_admin_decide_flag(p_change uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.c2b_feature_flag_changes;
begin
  perform c2b_private.c2b_require_staff(array['admin']);
  select * into f from public.c2b_feature_flag_changes where id = p_change for update;
  if f.id is null or f.status <> 'pending' then raise exception 'Nothing to decide'; end if;
  if f.proposed_by = auth.uid() then raise exception 'A second admin must decide this change' using errcode = '42501'; end if;
  if p_approve then
    update public.c2b_feature_flags set enabled = f.enabled, updated_at = now(), updated_by = auth.uid() where key = f.key;
  end if;
  update public.c2b_feature_flag_changes set status = case when p_approve then 'applied' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now() where id = f.id;
  perform c2b_private.c2b_audit(case when p_approve then 'flag.applied' else 'flag.rejected' end, 'feature_flag', f.id, null,
    jsonb_build_object('key', f.key, 'enabled', f.enabled));
end $$;

-- Operator settlement wallets (where sellers deposit the crypto leg). Staff-managed.
create table public.c2b_settlement_wallets (
  id uuid primary key default gen_random_uuid(),
  asset text not null references public.c2b_assets(code),
  network text not null check (char_length(network) between 2 and 40),
  address text not null check (char_length(address) between 20 and 200),
  label text not null default '' check (char_length(label) <= 80),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.c2b_settlement_wallets enable row level security;
create policy c2b_settlement_wallets_read on public.c2b_settlement_wallets for select to authenticated using (public.c2b_is_admin());
create unique index c2b_settlement_wallets_one_active on public.c2b_settlement_wallets (asset, network) where active;

-- ======================================================================
-- 1. Tables
-- ======================================================================
create sequence public.mp_order_seq;
create sequence public.mp_trade_seq;

create table public.mp_orders (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('ORD-' || lpad(nextval('public.mp_order_seq')::text, 6, '0')),
  seller_company_id uuid not null references public.c2b_companies(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  asset text not null references public.c2b_assets(code),
  network text not null check (char_length(network) between 2 and 40),
  amount numeric(38, 18) not null check (amount > 0),
  amount_remaining numeric(38, 18) not null check (amount_remaining >= 0),
  fiat text not null references public.c2b_assets(code),
  rate numeric(38, 12) not null check (rate > 0),
  payout_account_id uuid not null references public.c2b_beneficiaries(id),
  category_id uuid references public.c2b_payment_categories(id),
  pay_window interval not null default interval '24 hours' check (pay_window between interval '1 hour' and interval '7 days'),
  note text not null default '' check (char_length(note) <= 1000),
  expires_at timestamptz not null,
  status text not null default 'published' check (status in ('published', 'matched', 'cancelled', 'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (amount_remaining <= amount)
);
create index mp_orders_board_idx on public.mp_orders (status, asset, created_at desc);

create table public.mp_offers (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.mp_orders(id) on delete restrict,
  buyer_company_id uuid not null references public.c2b_companies(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  amount numeric(38, 18) not null check (amount > 0),
  rate numeric(38, 12) not null check (rate > 0),
  payout_account_id uuid not null references public.c2b_beneficiaries(id),
  note text not null default '' check (char_length(note) <= 1000),
  expires_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'expired', 'withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mp_offers_order_idx on public.mp_offers (order_id, status);
create unique index mp_offers_one_pending_per_buyer on public.mp_offers (order_id, buyer_company_id) where status = 'pending';

create table public.mp_trades (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('TRD-' || lpad(nextval('public.mp_trade_seq')::text, 6, '0')),
  order_id uuid not null unique references public.mp_orders(id) on delete restrict,
  offer_id uuid not null unique references public.mp_offers(id) on delete restrict,
  seller_company_id uuid not null references public.c2b_companies(id) on delete restrict,
  buyer_company_id uuid not null references public.c2b_companies(id) on delete restrict,
  asset text not null, network text not null, fiat text not null,
  amount numeric(38, 18) not null check (amount > 0),
  rate numeric(38, 12) not null check (rate > 0),
  fiat_total numeric(18, 2) not null,
  seller_fee_rate numeric(6, 3) not null, buyer_fee_rate numeric(6, 3) not null,
  seller_fee numeric(38, 18) not null, buyer_fee numeric(38, 18) not null,
  escrow_reserve numeric(38, 18) not null,
  buyer_net_settlement numeric(38, 18) not null,
  seller_instructions jsonb not null, buyer_instructions jsonb not null,
  pay_deadline timestamptz not null,
  payment_reference text check (char_length(payment_reference) <= 200),
  dispute_reason text check (char_length(dispute_reason) <= 4000),
  status text not null default 'activated' check (status in ('activated', 'escrow_funded', 'payment_reported', 'payment_confirmed',
    'release_prepared', 'disputed', 'completed', 'cancelled', 'expired')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (seller_company_id <> buyer_company_id),
  check (escrow_reserve = amount + seller_fee),
  check (buyer_net_settlement = amount - buyer_fee)
);
create index mp_trades_seller_idx on public.mp_trades (seller_company_id, status);
create index mp_trades_buyer_idx on public.mp_trades (buyer_company_id, status);

create table public.mp_movements (
  id uuid primary key default gen_random_uuid(),
  trade_id uuid not null references public.mp_trades(id) on delete restrict,
  purpose text not null check (purpose in ('escrow_in', 'release', 'refund')),
  asset text not null,
  amount numeric(38, 18) not null check (amount > 0),
  address text not null check (char_length(address) between 5 and 200),
  tx_reference text not null check (char_length(tx_reference) between 4 and 200),
  kyt_status text not null default 'not_screened' check (kyt_status in ('not_screened', 'clear', 'flagged')),
  note text not null default '' check (char_length(note) <= 1000),
  prepared_by uuid not null, prepared_at timestamptz not null default now(),
  confirmed_by uuid, confirmed_at timestamptz,
  void_reason text check (char_length(void_reason) <= 1000),
  status text not null default 'prepared' check (status in ('prepared', 'confirmed', 'voided')),
  check (confirmed_by is null or confirmed_by <> prepared_by)
);
create unique index mp_movements_one_active on public.mp_movements (trade_id, purpose) where status in ('prepared', 'confirmed');

alter table public.mp_orders enable row level security;
alter table public.mp_offers enable row level security;
alter table public.mp_trades enable row level security;
alter table public.mp_movements enable row level security;

-- ======================================================================
-- 2. Read access (no client writes: everything goes through the functions below)
-- ======================================================================
-- Public (used inside RLS policies); returns only the caller's own approved company.
create or replace function public.mp_my_company() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.company_id from public.c2b_members m join public.c2b_companies c on c.id = m.company_id
   where m.user_id = auth.uid() and c.status = 'approved' and public.c2b_aal_ok();
$$;

create policy mp_orders_read on public.mp_orders for select to authenticated using (
  public.c2b_is_admin()
  or seller_company_id = public.mp_my_company()
  or (status = 'published' and public.mp_my_company() is not null and public.c2b_feature_enabled('marketplace_enabled')));
create policy mp_offers_read on public.mp_offers for select to authenticated using (
  public.c2b_is_admin()
  or buyer_company_id = public.mp_my_company()
  or exists (select 1 from public.mp_orders o where o.id = order_id and o.seller_company_id = public.mp_my_company()));
create policy mp_trades_read on public.mp_trades for select to authenticated using (
  public.c2b_is_admin() or public.mp_my_company() in (seller_company_id, buyer_company_id));
create policy mp_movements_read on public.mp_movements for select to authenticated using (
  public.c2b_is_admin()
  or exists (select 1 from public.mp_trades t where t.id = trade_id and public.mp_my_company() in (t.seller_company_id, t.buyer_company_id)));

-- ======================================================================
-- 3. Transitions (enforced by the status guard trigger from Phase 2)
-- ======================================================================
insert into public.c2b_state_transitions (entity, from_status, to_status, actor_kinds, description) values
  ('mp_order', 'published', 'matched', '{client}', 'Seller accepts an offer, trade activated'),
  ('mp_order', 'published', 'cancelled', '{client,ops,admin}', 'Seller or staff cancels'),
  ('mp_order', 'published', 'expired', '{system}', 'Expiry job'),
  ('mp_offer', 'pending', 'accepted', '{client}', 'Seller accepts'),
  ('mp_offer', 'pending', 'rejected', '{client,system}', 'Seller rejects, or another offer was accepted'),
  ('mp_offer', 'pending', 'withdrawn', '{client}', 'Buyer withdraws'),
  ('mp_offer', 'pending', 'expired', '{system}', 'Expiry job'),
  ('mp_trade', 'activated', 'escrow_funded', '{compliance,admin}', 'Checker confirms the crypto deposit'),
  ('mp_trade', 'activated', 'expired', '{system}', 'No deposit before the deadline'),
  ('mp_trade', 'activated', 'cancelled', '{client,ops,admin}', 'Seller or staff cancels before funding'),
  ('mp_trade', 'escrow_funded', 'payment_reported', '{client}', 'Buyer (payer) reports the bank transfer'),
  ('mp_trade', 'escrow_funded', 'cancelled', '{compliance,admin}', 'Checker confirms a refund to the seller'),
  ('mp_trade', 'payment_reported', 'payment_confirmed', '{client,compliance,admin}', 'Seller (payee) confirms receipt, or staff verify evidence'),
  ('mp_trade', 'payment_confirmed', 'release_prepared', '{ops,admin}', 'Maker records the release to the buyer'),
  ('mp_trade', 'release_prepared', 'payment_confirmed', '{ops,compliance,admin}', 'Release voided'),
  ('mp_trade', 'release_prepared', 'completed', '{compliance,admin}', 'Checker confirms the release'),
  ('mp_trade', 'activated', 'disputed', '{client}', 'A party opens a dispute'),
  ('mp_trade', 'escrow_funded', 'disputed', '{client}', 'A party opens a dispute'),
  ('mp_trade', 'payment_reported', 'disputed', '{client}', 'A party opens a dispute'),
  ('mp_trade', 'payment_confirmed', 'disputed', '{client}', 'A party opens a dispute'),
  ('mp_trade', 'disputed', 'completed', '{compliance,admin}', 'Resolution approved by two staff (Phase 4)'),
  ('mp_trade', 'disputed', 'cancelled', '{compliance,admin}', 'Resolution approved by two staff (Phase 4)'),
  ('mp_movement', 'prepared', 'confirmed', '{compliance,admin}', 'Checker (a different person) confirms'),
  ('mp_movement', 'prepared', 'voided', '{ops,compliance,admin}', 'Maker or checker voids with a reason');

create trigger mp_orders_status_guard before update of status on public.mp_orders
  for each row execute function c2b_private.c2b_status_guard('mp_order');
create trigger mp_offers_status_guard before update of status on public.mp_offers
  for each row execute function c2b_private.c2b_status_guard('mp_offer');
create trigger mp_trades_status_guard before update of status on public.mp_trades
  for each row execute function c2b_private.c2b_status_guard('mp_trade');
create trigger mp_movements_status_guard before update of status on public.mp_movements
  for each row execute function c2b_private.c2b_status_guard('mp_movement');

-- Events of a trade (timeline) as a view over the generic event log.
create view public.mp_trade_events with (security_invoker = true) as
  select e.id, e.entity_id as trade_id, e.from_status, e.to_status, e.actor_id, e.actor_kind, e.note, e.at
    from public.c2b_state_events e where e.entity = 'mp_trade';

-- c2b_state_events.company_id is null for marketplace rows; let parties read their trade timeline.
drop policy c2b_state_events_read on public.c2b_state_events;
create policy c2b_state_events_read on public.c2b_state_events for select to authenticated using (
  public.c2b_is_admin()
  or (company_id is not null and public.c2b_owns_company(company_id::text) and public.c2b_aal_ok())
  or (entity = 'mp_trade' and exists (select 1 from public.mp_trades t where t.id = entity_id
        and public.mp_my_company() in (t.seller_company_id, t.buyer_company_id))));

-- ======================================================================
-- 4. Client functions
-- ======================================================================
create or replace function c2b_private.mp_actor_company(p_roles text[]) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v uuid;
begin
  perform c2b_private.mp_require_enabled();
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  v := c2b_private.c2b_my_company_for(p_roles);
  if not exists (select 1 from public.c2b_companies where id = v and status = 'approved') then
    raise exception 'Company must be approved before trading' using errcode = '42501';
  end if;
  return v;
end $$;

create or replace function public.mp_create_order(p_asset text, p_network text, p_amount numeric, p_fiat text, p_rate numeric,
  p_payout_account uuid, p_category uuid default null, p_pay_window_hours int default 24, p_valid_hours int default 72, p_note text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_company uuid; v_id uuid; b public.c2b_beneficiaries; v_dec int; v_fiat_kind text;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  perform c2b_private.c2b_hit('mp_create_order', 20, interval '1 hour');
  v_dec := c2b_private.c2b_asset_decimals(p_asset);
  if (select kind from public.c2b_assets where code = upper(p_asset)) <> 'crypto' then raise exception 'Choose a crypto asset to sell'; end if;
  select kind into v_fiat_kind from public.c2b_assets where code = upper(p_fiat) and active;
  if v_fiat_kind is distinct from 'fiat' then raise exception 'Choose a fiat currency'; end if;
  if p_amount is null or p_amount <= 0 or round(p_amount, v_dec) <> p_amount then raise exception 'Enter an amount with at most % decimals', v_dec; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'Enter the price'; end if;
  select * into b from public.c2b_beneficiaries where id = p_payout_account;
  if b.id is null or b.company_id <> v_company or b.status <> 'approved' or b.kind <> 'iban' then
    raise exception 'Choose an approved bank account of your company to receive the payment' using errcode = '42501';
  end if;
  if p_category is not null and not exists (select 1 from public.c2b_payment_categories where id = p_category and active) then
    raise exception 'Unknown category';
  end if;
  if p_pay_window_hours not between 1 and 168 or p_valid_hours not between 1 and 720 then raise exception 'Check the time limits'; end if;
  insert into public.mp_orders (seller_company_id, created_by, asset, network, amount, amount_remaining, fiat, rate, payout_account_id,
    category_id, pay_window, note, expires_at)
  values (v_company, auth.uid(), upper(p_asset), trim(p_network), p_amount, p_amount, upper(p_fiat), p_rate, b.id, p_category,
    make_interval(hours => p_pay_window_hours), coalesce(trim(p_note), ''), now() + make_interval(hours => p_valid_hours))
  returning id into v_id;
  perform c2b_private.c2b_audit('mp_order.published', 'mp_order', v_id, v_company, jsonb_build_object('asset', upper(p_asset), 'amount', p_amount, 'rate', p_rate));
  return v_id;
end $$;

create or replace function public.mp_cancel_order(p_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.mp_orders; v_company uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  select * into o from public.mp_orders where id = p_order for update;
  if o.id is null or o.seller_company_id <> v_company then raise exception 'Order not found' using errcode = '42501'; end if;
  perform c2b_private.c2b_assert_transition('mp_order', o.status, 'cancelled');
  update public.mp_orders set status = 'cancelled', updated_at = now() where id = o.id;
  update public.mp_offers set status = 'rejected', updated_at = now() where order_id = o.id and status = 'pending';
  perform c2b_private.c2b_audit('mp_order.cancelled', 'mp_order', o.id, v_company);
end $$;

create or replace function public.mp_place_offer(p_order uuid, p_payout_account uuid, p_valid_hours int default 24, p_note text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.mp_orders; v_company uuid; b public.c2b_beneficiaries; v_id uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  perform c2b_private.c2b_hit('mp_place_offer', 30, interval '1 hour');
  select * into o from public.mp_orders where id = p_order for share;
  if o.id is null then raise exception 'Order not found'; end if;
  if o.seller_company_id = v_company then raise exception 'You cannot make an offer on your own order' using errcode = '42501'; end if;
  if o.status <> 'published' or o.expires_at <= now() then raise exception 'This order is no longer open'; end if;
  select * into b from public.c2b_beneficiaries where id = p_payout_account;
  if b.id is null or b.company_id <> v_company or b.status <> 'approved' or b.kind <> 'wallet' then
    raise exception 'Choose an approved wallet of your company to receive the crypto' using errcode = '42501';
  end if;
  if p_valid_hours not between 1 and 168 then raise exception 'Check the time limit'; end if;
  -- MVP: full fill at the order price (partial fills and counter-prices later).
  insert into public.mp_offers (order_id, buyer_company_id, created_by, amount, rate, payout_account_id, note, expires_at)
  values (o.id, v_company, auth.uid(), o.amount_remaining, o.rate, b.id, coalesce(trim(p_note), ''),
          least(o.expires_at, now() + make_interval(hours => p_valid_hours)))
  returning id into v_id;
  perform c2b_private.c2b_audit('mp_offer.placed', 'mp_offer', v_id, v_company, jsonb_build_object('order', o.ref));
  perform c2b_private.c2b_notify('client', o.seller_company_id, 'mp_offer.placed', 'New offer on ' || o.ref,
    'A verified company made an offer on your order ' || o.ref || '. Review it in the cabinet.', v_id);
  return v_id;
exception when unique_violation then
  raise exception 'Your company already has a pending offer on this order';
end $$;

create or replace function public.mp_withdraw_offer(p_offer uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.mp_offers; v_company uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  select * into f from public.mp_offers where id = p_offer for update;
  if f.id is null or f.buyer_company_id <> v_company then raise exception 'Offer not found' using errcode = '42501'; end if;
  perform c2b_private.c2b_assert_transition('mp_offer', f.status, 'withdrawn');
  update public.mp_offers set status = 'withdrawn', updated_at = now() where id = f.id;
  perform c2b_private.c2b_audit('mp_offer.withdrawn', 'mp_offer', f.id, v_company);
end $$;

create or replace function public.mp_reject_offer(p_offer uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.mp_offers; o public.mp_orders; v_company uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  select * into f from public.mp_offers where id = p_offer for update;
  select * into o from public.mp_orders where id = f.order_id;
  if f.id is null or o.seller_company_id <> v_company then raise exception 'Offer not found' using errcode = '42501'; end if;
  perform c2b_private.c2b_assert_transition('mp_offer', f.status, 'rejected');
  update public.mp_offers set status = 'rejected', updated_at = now() where id = f.id;
  perform c2b_private.c2b_audit('mp_offer.rejected', 'mp_offer', f.id, v_company);
end $$;

-- Atomic activation: locks the order, then the offer; validates both parties and accounts; snapshots fees
-- and instructions; creates the trade; closes the order and every other pending offer.
create or replace function public.mp_activate_trade(p_offer uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_company uuid; f public.mp_offers; o public.mp_orders; sb public.c2b_beneficiaries; bb public.c2b_beneficiaries;
  w public.c2b_settlement_wallets; v_dec int; sr record; br record; v_sfee numeric; v_bfee numeric; v_id uuid; v_order uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  select order_id into v_order from public.mp_offers where id = p_offer;
  if v_order is null then raise exception 'Offer not found'; end if;
  select * into o from public.mp_orders where id = v_order for update;
  select * into f from public.mp_offers where id = p_offer for update;
  if o.seller_company_id <> v_company then raise exception 'Offer not found' using errcode = '42501'; end if;
  if o.status <> 'published' or o.expires_at <= now() then raise exception 'This order is no longer open'; end if;
  if f.status <> 'pending' or f.expires_at <= now() then raise exception 'This offer is no longer valid'; end if;
  if f.buyer_company_id = o.seller_company_id then raise exception 'A company cannot trade with itself' using errcode = '42501'; end if;
  if not exists (select 1 from public.c2b_companies where id = f.buyer_company_id and status = 'approved') then
    raise exception 'The buyer company is not approved' using errcode = '42501';
  end if;
  select * into sb from public.c2b_beneficiaries where id = o.payout_account_id;
  select * into bb from public.c2b_beneficiaries where id = f.payout_account_id;
  if sb.status <> 'approved' or bb.status <> 'approved' then raise exception 'An account of one party is no longer approved'; end if;
  perform c2b_private.c2b_assert_transition('mp_order', 'published', 'matched');
  v_dec := c2b_private.c2b_asset_decimals(o.asset);
  select * into sr from c2b_private.c2b_fee_rate(o.seller_company_id, 'seller');
  select * into br from c2b_private.c2b_fee_rate(f.buyer_company_id, 'buyer');
  v_sfee := c2b_private.c2b_fee_amount(f.amount, sr.rate_pct, v_dec);
  v_bfee := c2b_private.c2b_fee_amount(f.amount, br.rate_pct, v_dec);
  select * into w from public.c2b_settlement_wallets where asset = o.asset and network = o.network and active;
  insert into public.mp_trades (order_id, offer_id, seller_company_id, buyer_company_id, asset, network, fiat, amount, rate, fiat_total,
    seller_fee_rate, buyer_fee_rate, seller_fee, buyer_fee, escrow_reserve, buyer_net_settlement, seller_instructions, buyer_instructions, pay_deadline)
  values (o.id, f.id, o.seller_company_id, f.buyer_company_id, o.asset, o.network, o.fiat, f.amount, f.rate, round(f.amount * f.rate, 2),
    sr.rate_pct, br.rate_pct, v_sfee, v_bfee, f.amount + v_sfee, f.amount - v_bfee,
    jsonb_build_object('deposit_asset', o.asset, 'deposit_network', o.network, 'deposit_amount', f.amount + v_sfee,
      'deposit_address', coalesce(w.address, 'to be provided by Cryp2bus staff'),
      'receive_fiat', round(f.amount * f.rate, 2), 'receive_currency', o.fiat, 'receive_account', sb.label),
    jsonb_build_object('pay_fiat', round(f.amount * f.rate, 2), 'pay_currency', o.fiat, 'pay_to_holder', sb.holder_name,
      'pay_to_iban', sb.iban, 'pay_to_bic', sb.bic, 'pay_to_bank', sb.bank_name,
      'receive_asset', o.asset, 'receive_amount', f.amount - v_bfee, 'receive_network', bb.network, 'receive_address', bb.address),
    now() + o.pay_window)
  returning id into v_id;
  update public.mp_orders set status = 'matched', amount_remaining = 0, updated_at = now() where id = o.id;
  update public.mp_offers set status = 'accepted', updated_at = now() where id = f.id;
  update public.mp_offers set status = 'rejected', updated_at = now() where order_id = o.id and status = 'pending' and id <> f.id;
  perform c2b_private.c2b_audit('mp_trade.activated', 'mp_trade', v_id, o.seller_company_id,
    jsonb_build_object('order', o.ref, 'buyer', f.buyer_company_id, 'amount', f.amount, 'seller_fee', v_sfee, 'buyer_fee', v_bfee));
  perform c2b_private.c2b_notify('client', f.buyer_company_id, 'mp_trade.activated', 'Your offer was accepted',
    'Your offer on ' || o.ref || ' was accepted. Wait for the deposit confirmation, then pay by bank transfer as shown in the trade.', v_id);
  perform c2b_private.c2b_notify('admins', o.seller_company_id, 'mp_trade.activated', 'New marketplace trade',
    'A trade was activated on ' || o.ref || '. Watch for the seller deposit.', v_id);
  return v_id;
end $$;

create or replace function public.mp_report_payment(p_trade uuid, p_reference text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades; v_company uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  select * into t from public.mp_trades where id = p_trade for update;
  if t.id is null or v_company not in (t.seller_company_id, t.buyer_company_id) then raise exception 'Trade not found' using errcode = '42501'; end if;
  if v_company <> t.buyer_company_id then raise exception 'Only the paying company can report the payment' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_reference, ''))) < 4 then raise exception 'Enter the bank transfer reference'; end if;
  perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'payment_reported');
  perform set_config('c2b.transition_note', 'bank reference ' || trim(p_reference), true);
  update public.mp_trades set status = 'payment_reported', payment_reference = trim(p_reference), version = version + 1, updated_at = now() where id = t.id;
  perform c2b_private.c2b_audit('mp_trade.payment_reported', 'mp_trade', t.id, v_company, jsonb_build_object('reference', trim(p_reference)));
  perform c2b_private.c2b_notify('client', t.seller_company_id, 'mp_trade.payment_reported', 'Payment reported on ' || t.ref,
    'The buyer reported the bank transfer. Check your account and confirm receipt in the cabinet.', t.id);
end $$;

create or replace function public.mp_confirm_payment(p_trade uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades; v_company uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  select * into t from public.mp_trades where id = p_trade for update;
  if t.id is null or v_company not in (t.seller_company_id, t.buyer_company_id) then raise exception 'Trade not found' using errcode = '42501'; end if;
  if v_company <> t.seller_company_id then raise exception 'Only the receiving company can confirm the payment' using errcode = '42501'; end if;
  perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'payment_confirmed');
  update public.mp_trades set status = 'payment_confirmed', version = version + 1, updated_at = now() where id = t.id;
  perform c2b_private.c2b_audit('mp_trade.payment_confirmed', 'mp_trade', t.id, v_company);
  perform c2b_private.c2b_notify('admins', t.seller_company_id, 'mp_trade.payment_confirmed', 'Release needed: ' || t.ref,
    'The seller confirmed the fiat payment. Prepare the release to the buyer.', t.id);
end $$;

create or replace function public.mp_open_trade_dispute(p_trade uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades; v_company uuid;
begin
  v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
  select * into t from public.mp_trades where id = p_trade for update;
  if t.id is null or v_company not in (t.seller_company_id, t.buyer_company_id) then raise exception 'Trade not found' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Describe the problem (at least 10 characters)'; end if;
  perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'disputed');
  perform set_config('c2b.transition_note', left(trim(p_reason), 500), true);
  update public.mp_trades set status = 'disputed', dispute_reason = trim(p_reason), version = version + 1, updated_at = now() where id = t.id;
  perform c2b_private.c2b_audit('mp_trade.disputed', 'mp_trade', t.id, v_company, jsonb_build_object('reason', trim(p_reason)));
  perform c2b_private.c2b_notify('admins', v_company, 'mp_trade.disputed', 'Dispute on ' || t.ref, 'A party opened a dispute. Review the trade.', t.id);
end $$;

create or replace function public.mp_cancel_trade(p_trade uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades; v_company uuid;
begin
  select * into t from public.mp_trades where id = p_trade for update;
  if t.id is null then raise exception 'Trade not found'; end if;
  if c2b_private.c2b_staff_has(array['ops', 'admin']) then
    null;
  else
    v_company := c2b_private.mp_actor_company(array['admin', 'trader']);
    if v_company <> t.seller_company_id then raise exception 'Only the seller or staff can cancel before funding' using errcode = '42501'; end if;
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give a reason'; end if;
  perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'cancelled');
  if t.status <> 'activated' then raise exception 'After funding, cancellation goes through a refund'; end if;
  perform set_config('c2b.transition_note', left(trim(p_reason), 500), true);
  update public.mp_trades set status = 'cancelled', version = version + 1, updated_at = now() where id = t.id;
  perform c2b_private.c2b_audit('mp_trade.cancelled', 'mp_trade', t.id, t.seller_company_id, jsonb_build_object('reason', trim(p_reason)));
end $$;

-- ======================================================================
-- 5. Staff: movements with maker-checker
-- ======================================================================
create or replace function public.mp_admin_prepare_movement(p_trade uuid, p_purpose text, p_tx_reference text, p_note text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.mp_trades; v_id uuid; v_amount numeric; v_address text;
begin
  perform c2b_private.c2b_require_staff(array['ops', 'admin']);
  select * into t from public.mp_trades where id = p_trade for update;
  if t.id is null then raise exception 'Trade not found'; end if;
  if char_length(trim(coalesce(p_tx_reference, ''))) < 4 then raise exception 'Enter the transaction reference'; end if;
  if p_purpose = 'escrow_in' then
    if t.status <> 'activated' then raise exception 'The deposit can be recorded only for an activated trade'; end if;
    v_amount := t.escrow_reserve; v_address := coalesce(t.seller_instructions->>'deposit_address', '');
  elsif p_purpose = 'release' then
    perform c2b_private.c2b_assert_transition('mp_trade', t.status, 'release_prepared');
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
  if p_purpose = 'release' then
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
  if m.kyt_status = 'flagged' then raise exception 'The address is flagged by screening' using errcode = '42501'; end if;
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

-- ======================================================================
-- 6. Expiry job (system actor)
-- ======================================================================
create or replace function c2b_private.mp_expire_due() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n_off int; n_ord int; n_trd int;
begin
  update public.mp_offers set status = 'expired', updated_at = now() where status = 'pending' and expires_at <= now();
  get diagnostics n_off = row_count;
  update public.mp_offers f set status = 'rejected', updated_at = now()
    from public.mp_orders o where f.order_id = o.id and f.status = 'pending' and o.status = 'published' and o.expires_at <= now();
  update public.mp_orders set status = 'expired', updated_at = now() where status = 'published' and expires_at <= now();
  get diagnostics n_ord = row_count;
  update public.mp_trades set status = 'expired', version = version + 1, updated_at = now() where status = 'activated' and pay_deadline <= now();
  get diagnostics n_trd = row_count;
  return jsonb_build_object('offers', n_off, 'orders', n_ord, 'trades', n_trd);
end $$;
select cron.schedule('mp-expire', '*/5 * * * *', $$select c2b_private.mp_expire_due()$$);

-- ======================================================================
-- 7. Grants
-- ======================================================================
revoke all on all functions in schema c2b_private from public, anon, authenticated;
revoke all on public.mp_orders, public.mp_offers, public.mp_trades, public.mp_movements, public.c2b_feature_flags,
  public.c2b_feature_flag_changes, public.c2b_settlement_wallets, public.mp_trade_events from public, anon, authenticated;
grant select on public.mp_orders, public.mp_offers, public.mp_trades, public.mp_movements, public.c2b_feature_flags,
  public.c2b_feature_flag_changes, public.c2b_settlement_wallets, public.mp_trade_events to authenticated;
revoke all on sequence public.mp_order_seq, public.mp_trade_seq from public, anon, authenticated;
revoke execute on function public.mp_my_company(), public.c2b_feature_enabled(text), public.c2b_admin_propose_flag(text, boolean, text), public.c2b_admin_decide_flag(uuid, boolean),
  public.mp_create_order(text, text, numeric, text, numeric, uuid, uuid, int, int, text), public.mp_cancel_order(uuid),
  public.mp_place_offer(uuid, uuid, int, text), public.mp_withdraw_offer(uuid), public.mp_reject_offer(uuid), public.mp_activate_trade(uuid),
  public.mp_report_payment(uuid, text), public.mp_confirm_payment(uuid), public.mp_open_trade_dispute(uuid, text), public.mp_cancel_trade(uuid, text),
  public.mp_admin_prepare_movement(uuid, text, text, text), public.mp_admin_confirm_movement(uuid, boolean, text) from public, anon;
grant execute on function public.mp_my_company(), public.c2b_feature_enabled(text), public.c2b_admin_propose_flag(text, boolean, text), public.c2b_admin_decide_flag(uuid, boolean),
  public.mp_create_order(text, text, numeric, text, numeric, uuid, uuid, int, int, text), public.mp_cancel_order(uuid),
  public.mp_place_offer(uuid, uuid, int, text), public.mp_withdraw_offer(uuid), public.mp_reject_offer(uuid), public.mp_activate_trade(uuid),
  public.mp_report_payment(uuid, text), public.mp_confirm_payment(uuid), public.mp_open_trade_dispute(uuid, text), public.mp_cancel_trade(uuid, text),
  public.mp_admin_prepare_movement(uuid, text, text, text), public.mp_admin_confirm_movement(uuid, boolean, text) to authenticated;
