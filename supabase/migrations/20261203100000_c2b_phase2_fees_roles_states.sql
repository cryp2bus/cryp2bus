-- Cryp2bus Phase 2 (ADR 0010, 0015, 0016, 0018): reference data, fee engine with per-asset precision,
-- personal tariffs with four-eyes, staff roles ops/compliance/admin, state-transition table with guards.
-- Additive: existing RPCs keep working. Existing staff (c2b_admins) receive all three roles.

-- ======================================================================
-- 1. Assets and per-asset precision
-- ======================================================================
create table public.c2b_assets (
  code text primary key check (code ~ '^[A-Z0-9]{2,10}$'),
  kind text not null check (kind in ('crypto', 'fiat')),
  name text not null check (char_length(name) between 2 and 60),
  decimals int not null check (decimals between 0 and 18),
  display_decimals int not null check (display_decimals between 0 and 18),
  active boolean not null default true,
  sort_order int not null default 0,
  check (display_decimals <= decimals)
);
alter table public.c2b_assets enable row level security;
create policy c2b_assets_read on public.c2b_assets for select to anon, authenticated using (true);
insert into public.c2b_assets (code, kind, name, decimals, display_decimals, sort_order) values
  ('BTC', 'crypto', 'Bitcoin', 8, 8, 10),
  ('ETH', 'crypto', 'Ether', 18, 8, 20),
  ('USDT', 'crypto', 'Tether USD', 6, 2, 30),
  ('USDC', 'crypto', 'USD Coin', 6, 2, 40),
  ('EUR', 'fiat', 'Euro', 2, 2, 100),
  ('USD', 'fiat', 'US dollar', 2, 2, 110),
  ('GBP', 'fiat', 'Pound sterling', 2, 2, 120),
  ('CHF', 'fiat', 'Swiss franc', 2, 2, 130);

-- Postgres round(numeric, n) rounds half away from zero, as ADR 0015 requires.
create or replace function c2b_private.c2b_round_amount(p_amount numeric, p_decimals int) returns numeric
language sql immutable set search_path = '' as $$
  select round(p_amount, p_decimals);
$$;

create or replace function c2b_private.c2b_asset_decimals(p_asset text) returns int
language plpgsql stable security definer set search_path = '' as $$
declare v int;
begin
  select a.decimals into v from public.c2b_assets a where a.code = upper(trim(p_asset)) and a.active;
  if v is null then raise exception 'Unknown or inactive asset: %', p_asset using errcode = '22023'; end if;
  return v;
end $$;

-- ======================================================================
-- 2. Staff roles (ops, compliance, admin). c2b_admins stays the staff membership list.
-- ======================================================================
create table public.c2b_staff_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('ops', 'compliance', 'admin')),
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);
alter table public.c2b_staff_roles enable row level security;

-- Backfill: every current admin keeps full rights (ADR 0010: existing admins must keep working).
insert into public.c2b_staff_roles (user_id, role)
select a.user_id, r.role from public.c2b_admins a cross join (values ('ops'), ('compliance'), ('admin')) r(role)
on conflict do nothing;

-- Allowlist entries may carry the roles to grant on sign-up (default: all three, as before).
alter table public.c2b_admin_allowlist add column if not exists roles text[] not null default array['ops', 'compliance', 'admin'];
alter table public.c2b_admin_allowlist add constraint c2b_admin_allowlist_roles_check
  check (roles <@ array['ops', 'compliance', 'admin'] and cardinality(roles) >= 1);

create or replace function c2b_private.c2b_admin_default_roles() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_roles text[];
begin
  if exists (select 1 from public.c2b_staff_roles s where s.user_id = new.user_id) then return new; end if;
  select l.roles into v_roles from public.c2b_admin_allowlist l where lower(l.email) = lower(new.email);
  insert into public.c2b_staff_roles (user_id, role, granted_by)
  select new.user_id, r, auth.uid() from unnest(coalesce(v_roles, array['ops', 'compliance', 'admin'])) r
  on conflict do nothing;
  return new;
end $$;
create trigger c2b_admin_default_roles after insert on public.c2b_admins
  for each row execute function c2b_private.c2b_admin_default_roles();

-- True when the caller is staff in an aal2 session and holds one of the roles.
create or replace function c2b_private.c2b_staff_has(p_roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.c2b_is_admin()
     and exists (select 1 from public.c2b_staff_roles s where s.user_id = auth.uid() and s.role = any (p_roles));
$$;

create or replace function c2b_private.c2b_require_staff(p_roles text[]) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not c2b_private.c2b_staff_has(p_roles) then
    raise exception 'Staff role % with second factor required', array_to_string(p_roles, ' or ') using errcode = '42501';
  end if;
end $$;

create or replace function public.c2b_my_staff_roles() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(s.role order by s.role), '{}') from public.c2b_staff_roles s
   where s.user_id = auth.uid() and public.c2b_is_admin_member();
$$;

-- Staff cannot be members of client companies (ADR 0018).
create or replace function c2b_private.c2b_members_not_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.c2b_staff_roles s where s.user_id = new.user_id) then
    raise exception 'Staff accounts cannot be members of client companies' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger c2b_members_not_staff before insert on public.c2b_members
  for each row execute function c2b_private.c2b_members_not_staff();

create or replace function public.c2b_admin_grant_staff_role(p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_email text;
begin
  perform c2b_private.c2b_require_staff(array['admin']);
  if p_role not in ('ops', 'compliance', 'admin') then raise exception 'Role must be ops, compliance or admin'; end if;
  select u.id, u.email into v_user, v_email from auth.users u
   where lower(u.email) = lower(trim(p_email)) and u.email_confirmed_at is not null;
  if v_user is null then raise exception 'No confirmed account with this e-mail'; end if;
  if exists (select 1 from public.c2b_members m where m.user_id = v_user) then
    raise exception 'This account belongs to a client company and cannot get a staff role' using errcode = '42501';
  end if;
  insert into public.c2b_staff_roles (user_id, role, granted_by) values (v_user, p_role, auth.uid()) on conflict do nothing;
  insert into public.c2b_admins (user_id, email) values (v_user, v_email) on conflict (user_id) do nothing;
  perform c2b_private.c2b_audit('staff.role_granted', 'staff', v_user, null, jsonb_build_object('role', p_role, 'email', v_email));
end $$;

create or replace function public.c2b_admin_revoke_staff_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform c2b_private.c2b_require_staff(array['admin']);
  if p_user = auth.uid() and p_role = 'admin' then raise exception 'You cannot remove your own admin role' using errcode = '42501'; end if;
  perform 1 from public.c2b_staff_roles where role = 'admin' for update;
  if p_role = 'admin' and (select count(*) from public.c2b_staff_roles where role = 'admin' and user_id <> p_user) < 1 then
    raise exception 'At least one admin must remain';
  end if;
  delete from public.c2b_staff_roles where user_id = p_user and role = p_role;
  if not found then raise exception 'This person does not have that role'; end if;
  if not exists (select 1 from public.c2b_staff_roles where user_id = p_user) then
    delete from public.c2b_admins where user_id = p_user;
  end if;
  perform c2b_private.c2b_audit('staff.role_revoked', 'staff', p_user, null, jsonb_build_object('role', p_role));
end $$;

create policy c2b_staff_roles_read on public.c2b_staff_roles for select to authenticated
  using (user_id = auth.uid() or public.c2b_is_admin());

-- ======================================================================
-- 3. State-transition table, transition events and the status guard
-- ======================================================================
create table public.c2b_state_transitions (
  entity text not null check (entity ~ '^[a-z_]{3,40}$'),
  from_status text not null,
  to_status text not null,
  actor_kinds text[] not null check (actor_kinds <@ array['client', 'ops', 'compliance', 'admin', 'system'] and cardinality(actor_kinds) >= 1),
  description text not null default '',
  primary key (entity, from_status, to_status),
  check (from_status <> to_status)
);
alter table public.c2b_state_transitions enable row level security;
create policy c2b_state_transitions_read on public.c2b_state_transitions for select to authenticated using (true);

create table public.c2b_state_events (
  id bigint generated always as identity primary key,
  entity text not null,
  entity_id uuid not null,
  company_id uuid,
  from_status text not null,
  to_status text not null,
  actor_id uuid,
  actor_kind text not null,
  note text,
  at timestamptz not null default now()
);
alter table public.c2b_state_events enable row level security;
create index c2b_state_events_entity_idx on public.c2b_state_events (entity, entity_id, at);
create policy c2b_state_events_read on public.c2b_state_events for select to authenticated
  using (public.c2b_is_admin() or (company_id is not null and public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()));

-- Seed: every transition that the existing RPCs perform (desk requests, KYB, beneficiaries, disputes).
insert into public.c2b_state_transitions (entity, from_status, to_status, actor_kinds, description) values
  ('request', 'pending', 'quoted', '{ops,admin}', 'Staff sends a quote'),
  ('request', 'quoted', 'accepted', '{client}', 'Client accepts the quote before it expires'),
  ('request', 'accepted', 'awaiting_confirmation', '{ops,admin}', 'Maker records the execution'),
  ('request', 'awaiting_confirmation', 'executed', '{compliance,admin}', 'Checker (another person) confirms'),
  ('request', 'awaiting_confirmation', 'accepted', '{compliance,admin}', 'Checker sends the execution back'),
  ('request', 'pending', 'cancelled', '{client,system}', 'Client cancels, or retention closes after 30 days'),
  ('request', 'quoted', 'cancelled', '{client,system}', 'Client cancels, or retention closes an expired quote'),
  ('request', 'pending', 'rejected', '{ops,compliance,admin}', 'Staff rejects'),
  ('request', 'quoted', 'rejected', '{ops,compliance,admin}', 'Staff rejects'),
  ('request', 'accepted', 'rejected', '{ops,compliance,admin}', 'Staff rejects before execution'),
  ('company', 'draft', 'submitted', '{client}', 'Client submits KYB'),
  ('company', 'rejected', 'submitted', '{client}', 'Client resubmits KYB'),
  ('company', 'submitted', 'approved', '{compliance,admin}', 'KYB approved'),
  ('company', 'submitted', 'rejected', '{compliance,admin}', 'KYB rejected with a reason'),
  ('beneficiary', 'pending', 'approved', '{compliance,admin}', 'Wallet or IBAN approved'),
  ('beneficiary', 'pending', 'rejected', '{compliance,admin}', 'Wallet or IBAN rejected'),
  ('beneficiary', 'pending', 'archived', '{client}', 'Client archives'),
  ('beneficiary', 'approved', 'archived', '{client}', 'Client archives'),
  ('beneficiary', 'rejected', 'archived', '{client}', 'Client archives'),
  ('dispute', 'open', 'resolution_proposed', '{compliance,admin}', 'First staff member proposes a resolution'),
  ('dispute', 'resolution_proposed', 'resolved', '{compliance,admin}', 'Second staff member approves'),
  ('dispute', 'resolution_proposed', 'open', '{compliance,admin}', 'Second staff member rejects the proposal'),
  ('dispute', 'open', 'withdrawn', '{client}', 'Client withdraws'),
  ('dispute', 'resolution_proposed', 'withdrawn', '{client}', 'Client withdraws');

create or replace function c2b_private.c2b_actor_kinds() returns text[]
language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then array['system']
    else coalesce((select array_agg(s.role) from public.c2b_staff_roles s where s.user_id = auth.uid() and public.c2b_is_admin()), '{}')
      || case when exists (select 1 from public.c2b_members m where m.user_id = auth.uid())
               or exists (select 1 from public.c2b_companies c where c.owner_id = auth.uid())
              then array['client'] else '{}' end
  end;
$$;

-- Validates that the caller may perform this transition (used by new RPCs before they update a locked row).
create or replace function c2b_private.c2b_assert_transition(p_entity text, p_from text, p_to text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare t public.c2b_state_transitions;
begin
  select * into t from public.c2b_state_transitions where entity = p_entity and from_status = p_from and to_status = p_to;
  if t.entity is null then
    raise exception '% cannot move from % to %', initcap(replace(p_entity, '_', ' ')), p_from, p_to using errcode = '23514';
  end if;
  if not (t.actor_kinds && c2b_private.c2b_actor_kinds()) then
    raise exception 'You are not allowed to move this % from % to %', replace(p_entity, '_', ' '), p_from, p_to using errcode = '42501';
  end if;
end $$;

-- Row trigger (argument = entity name): any status change must be in the table; terminal states have
-- no outgoing rows and are therefore immutable. Writes one event row per change.
-- Optional note: set_config('c2b.transition_note', '...', true) before the update.
create or replace function c2b_private.c2b_status_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_entity text := tg_argv[0]; v_old jsonb := to_jsonb(old); v_new jsonb := to_jsonb(new); v_kind text;
begin
  if (v_old->>'status') is not distinct from (v_new->>'status') then return new; end if;
  if not exists (select 1 from public.c2b_state_transitions t
                  where t.entity = v_entity and t.from_status = v_old->>'status' and t.to_status = v_new->>'status') then
    raise exception '% cannot move from % to %', initcap(replace(v_entity, '_', ' ')), v_old->>'status', v_new->>'status' using errcode = '23514';
  end if;
  v_kind := case when auth.uid() is null then 'system' when public.c2b_is_admin_member() then 'staff' else 'client' end;
  insert into public.c2b_state_events (entity, entity_id, company_id, from_status, to_status, actor_id, actor_kind, note)
  values (v_entity, (v_new->>'id')::uuid,
          coalesce(nullif(v_new->>'company_id', ''), case when v_entity = 'company' then v_new->>'id' end)::uuid,
          v_old->>'status', v_new->>'status', auth.uid(), v_kind,
          nullif(current_setting('c2b.transition_note', true), ''));
  return new;
end $$;

create trigger c2b_requests_status_guard before update of status on public.c2b_requests
  for each row execute function c2b_private.c2b_status_guard('request');
create trigger c2b_companies_status_guard before update of status on public.c2b_companies
  for each row execute function c2b_private.c2b_status_guard('company');
create trigger c2b_beneficiaries_status_guard before update of status on public.c2b_beneficiaries
  for each row execute function c2b_private.c2b_status_guard('beneficiary');
create trigger c2b_disputes_status_guard before update of status on public.c2b_disputes
  for each row execute function c2b_private.c2b_status_guard('dispute');

-- ======================================================================
-- 4. Fee engine (ADR 0015). numeric only; fee rounded to the asset's decimals, half away from zero.
--    Rate resolution: active client schedule -> global c2b_fee_settings -> default 0.5%.
--    The global minimum (c2b_fee_settings.min_fee_pct) is a floor for every rate.
-- ======================================================================
create table public.c2b_fee_schedules (
  company_id uuid primary key references public.c2b_companies(id) on delete cascade,
  desk_fee_pct numeric(6, 3) check (desk_fee_pct between 0 and 10),
  seller_fee_pct numeric(6, 3) check (seller_fee_pct between 0 and 10),
  buyer_fee_pct numeric(6, 3) check (buyer_fee_pct between 0 and 10),
  active boolean not null default true,
  note text not null default '' check (char_length(note) <= 500),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.c2b_fee_schedules enable row level security;
create policy c2b_fee_schedules_read on public.c2b_fee_schedules for select to authenticated
  using (public.c2b_is_admin() or (public.c2b_owns_company(company_id::text) and public.c2b_aal_ok()));

create table public.c2b_fee_schedule_changes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.c2b_companies(id) on delete cascade,
  desk_fee_pct numeric(6, 3) check (desk_fee_pct between 0 and 10),
  seller_fee_pct numeric(6, 3) check (seller_fee_pct between 0 and 10),
  buyer_fee_pct numeric(6, 3) check (buyer_fee_pct between 0 and 10),
  active boolean not null default true,
  reason text not null check (char_length(reason) between 5 and 500),
  status text not null default 'pending' check (status in ('pending', 'applied', 'rejected', 'withdrawn')),
  proposed_by uuid not null,
  proposed_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz
);
alter table public.c2b_fee_schedule_changes enable row level security;
create unique index c2b_fee_schedule_changes_one_pending on public.c2b_fee_schedule_changes (company_id) where status = 'pending';
create policy c2b_fee_schedule_changes_read on public.c2b_fee_schedule_changes for select to authenticated using (public.c2b_is_admin());

insert into public.c2b_state_transitions (entity, from_status, to_status, actor_kinds, description) values
  ('fee_schedule_change', 'pending', 'applied', '{admin}', 'Second admin approves a personal tariff'),
  ('fee_schedule_change', 'pending', 'rejected', '{admin}', 'Second admin rejects'),
  ('fee_schedule_change', 'pending', 'withdrawn', '{admin}', 'Proposer withdraws');
create trigger c2b_fee_schedule_changes_status_guard before update of status on public.c2b_fee_schedule_changes
  for each row execute function c2b_private.c2b_status_guard('fee_schedule_change');

-- Pure arithmetic, used by the engine and by the test vectors.
create or replace function c2b_private.c2b_fee_amount(p_amount numeric, p_rate_pct numeric, p_decimals int) returns numeric
language sql immutable set search_path = '' as $$
  select round(p_amount * p_rate_pct / 100, p_decimals);
$$;

create or replace function c2b_private.c2b_fee_rate(p_company uuid, p_side text, out rate_pct numeric, out source text)
language plpgsql stable security definer set search_path = '' as $$
declare fs public.c2b_fee_settings; s public.c2b_fee_schedules; v numeric;
begin
  if p_side not in ('desk', 'seller', 'buyer') then raise exception 'Side must be desk, seller or buyer' using errcode = '22023'; end if;
  select * into fs from public.c2b_fee_settings where id = 1;
  if p_company is not null then
    select * into s from public.c2b_fee_schedules where company_id = p_company and active;
    v := case p_side when 'desk' then s.desk_fee_pct when 'seller' then s.seller_fee_pct else s.buyer_fee_pct end;
  end if;
  if v is not null then
    rate_pct := v; source := 'client_schedule';
  elsif fs.default_fee_pct is not null then
    rate_pct := fs.default_fee_pct; source := 'global';
  else
    rate_pct := 0.5; source := 'default';
  end if;
  if fs.min_fee_pct is not null and rate_pct < fs.min_fee_pct then
    rate_pct := fs.min_fee_pct; source := source || '+floor';
  end if;
end $$;

-- Fee for an amount of an asset. Callable by staff (any company) or by a member of the company.
-- Returns fee, net (amount - fee) and gross (amount + fee) in the asset's own precision.
create or replace function public.c2b_compute_fees(p_company uuid, p_asset text, p_amount numeric, p_side text default 'desk')
returns table (asset text, amount numeric, rate_pct numeric, rate_source text, fee numeric, net_amount numeric, gross_amount numeric, decimals int)
language plpgsql stable security definer set search_path = '' as $$
declare v_dec int; r record; v_amt numeric;
begin
  if p_company is not null and not (public.c2b_is_admin() or public.c2b_member_can(p_company, array['admin', 'trader', 'viewer'])) then
    raise exception 'Company not found' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be greater than zero' using errcode = '22023'; end if;
  v_dec := c2b_private.c2b_asset_decimals(p_asset);
  v_amt := round(p_amount, v_dec);
  if v_amt <> p_amount then raise exception 'Amount has more than % decimals for %', v_dec, upper(p_asset) using errcode = '22023'; end if;
  select * into r from c2b_private.c2b_fee_rate(p_company, p_side);
  asset := upper(trim(p_asset)); amount := v_amt; rate_pct := r.rate_pct; rate_source := r.source; decimals := v_dec;
  fee := c2b_private.c2b_fee_amount(v_amt, r.rate_pct, v_dec);
  net_amount := v_amt - fee; gross_amount := v_amt + fee;
  return next;
end $$;

create or replace function public.c2b_admin_propose_fee_schedule(p_company uuid, p_desk numeric, p_seller numeric, p_buyer numeric,
  p_active boolean, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; fs public.c2b_fee_settings;
begin
  perform c2b_private.c2b_require_staff(array['admin']);
  if not exists (select 1 from public.c2b_companies where id = p_company) then raise exception 'Company not found'; end if;
  if public.c2b_member_can(p_company, array['admin', 'trader', 'viewer']) then
    raise exception 'You cannot set a tariff for your own company' using errcode = '42501';
  end if;
  select * into fs from public.c2b_fee_settings where id = 1;
  if least(coalesce(p_desk, 99), coalesce(p_seller, 99), coalesce(p_buyer, 99)) < fs.min_fee_pct then
    raise exception 'A personal rate cannot be below the minimum of % percent', fs.min_fee_pct;
  end if;
  insert into public.c2b_fee_schedule_changes (company_id, desk_fee_pct, seller_fee_pct, buyer_fee_pct, active, reason, proposed_by)
  values (p_company, p_desk, p_seller, p_buyer, coalesce(p_active, true), trim(p_reason), auth.uid()) returning id into v_id;
  perform c2b_private.c2b_audit('fee_schedule.proposed', 'fee_schedule_change', v_id, p_company,
    jsonb_build_object('desk', p_desk, 'seller', p_seller, 'buyer', p_buyer, 'active', p_active, 'reason', p_reason));
  return v_id;
exception when unique_violation then
  raise exception 'There is already a pending tariff change for this company';
end $$;

create or replace function public.c2b_admin_decide_fee_schedule(p_change uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.c2b_fee_schedule_changes; fs public.c2b_fee_settings;
begin
  perform c2b_private.c2b_require_staff(array['admin']);
  select * into f from public.c2b_fee_schedule_changes where id = p_change for update;
  if f.id is null or f.status <> 'pending' then raise exception 'Nothing to decide'; end if;
  if public.c2b_member_can(f.company_id, array['admin', 'trader', 'viewer']) then
    raise exception 'You cannot decide a tariff for your own company' using errcode = '42501';
  end if;
  if not p_approve and f.proposed_by = auth.uid() then
    update public.c2b_fee_schedule_changes set status = 'withdrawn', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform c2b_private.c2b_audit('fee_schedule.withdrawn', 'fee_schedule_change', f.id, f.company_id);
    return;
  end if;
  if f.proposed_by = auth.uid() then raise exception 'A second admin must approve this change' using errcode = '42501'; end if;
  if p_approve then
    select * into fs from public.c2b_fee_settings where id = 1;
    if least(coalesce(f.desk_fee_pct, 99), coalesce(f.seller_fee_pct, 99), coalesce(f.buyer_fee_pct, 99)) < fs.min_fee_pct then
      raise exception 'The proposed rate is now below the minimum of % percent', fs.min_fee_pct;
    end if;
    insert into public.c2b_fee_schedules (company_id, desk_fee_pct, seller_fee_pct, buyer_fee_pct, active, note, updated_by, updated_at)
    values (f.company_id, f.desk_fee_pct, f.seller_fee_pct, f.buyer_fee_pct, f.active, f.reason, auth.uid(), now())
    on conflict (company_id) do update set desk_fee_pct = excluded.desk_fee_pct, seller_fee_pct = excluded.seller_fee_pct,
      buyer_fee_pct = excluded.buyer_fee_pct, active = excluded.active, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
    update public.c2b_fee_schedule_changes set status = 'applied', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform c2b_private.c2b_audit('fee_schedule.applied', 'fee_schedule_change', f.id, f.company_id, to_jsonb(f) - 'id');
  else
    update public.c2b_fee_schedule_changes set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = f.id;
    perform c2b_private.c2b_audit('fee_schedule.rejected', 'fee_schedule_change', f.id, f.company_id);
  end if;
end $$;

-- ======================================================================
-- 5. Payment categories and countries (reference data, staff-managed)
-- ======================================================================
create table public.c2b_payment_categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]{2,40}$'),
  name text not null check (char_length(name) between 2 and 80),
  description text not null default '' check (char_length(description) <= 300),
  active boolean not null default true,
  sort_order int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.c2b_payment_categories enable row level security;
create policy c2b_payment_categories_read on public.c2b_payment_categories for select to authenticated using (active or public.c2b_is_admin());
insert into public.c2b_payment_categories (code, name, description, sort_order) values
  ('supplier_invoice', 'Supplier invoice', 'Payment for goods or services under an invoice', 10),
  ('trade_settlement', 'Trade settlement', 'Settlement of a B2B trade between companies', 20),
  ('treasury', 'Treasury transfer', 'Moving funds between accounts of the same company', 30),
  ('services', 'Professional services', 'Consulting, software, marketing and similar services', 40),
  ('logistics', 'Logistics', 'Freight, shipping and customs', 50),
  ('other', 'Other', 'Anything else, described in the note', 99);

create or replace function public.c2b_admin_upsert_category(p_code text, p_name text, p_description text, p_active boolean, p_sort int)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform c2b_private.c2b_require_staff(array['admin']);
  insert into public.c2b_payment_categories (code, name, description, active, sort_order)
  values (lower(trim(p_code)), trim(p_name), coalesce(trim(p_description), ''), coalesce(p_active, true), coalesce(p_sort, 0))
  on conflict (code) do update set name = excluded.name, description = excluded.description, active = excluded.active,
    sort_order = excluded.sort_order, updated_at = now()
  returning id into v_id;
  perform c2b_private.c2b_audit('category.saved', 'payment_category', v_id, null, jsonb_build_object('code', p_code, 'active', p_active));
  return v_id;
end $$;

create table public.c2b_countries (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  name text not null check (char_length(name) between 2 and 80),
  region text not null check (region in ('Europe', 'United Kingdom', 'Middle East', 'Asia-Pacific', 'Americas', 'Africa', 'Other')),
  status text not null default 'supported' check (status in ('supported', 'restricted', 'coming_soon')),
  status_reason text check (char_length(status_reason) <= 300),
  launch_priority boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.c2b_countries enable row level security;
create policy c2b_countries_read on public.c2b_countries for select to anon, authenticated using (true);

-- Changing the list is a compliance decision: compliance or admin, reason required, audited.
-- The restricted list follows the public Restricted Countries page; changes are to be confirmed by counsel.
create or replace function public.c2b_admin_set_country_status(p_code text, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.c2b_countries;
begin
  perform c2b_private.c2b_require_staff(array['compliance', 'admin']);
  if p_status not in ('supported', 'restricted', 'coming_soon') then raise exception 'Status must be supported, restricted or coming_soon'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give a reason (at least 5 characters)'; end if;
  select * into c from public.c2b_countries where code = upper(trim(p_code)) for update;
  if c.code is null then raise exception 'Unknown country code'; end if;
  update public.c2b_countries set status = p_status, status_reason = trim(p_reason), updated_at = now(), updated_by = auth.uid() where code = c.code;
  perform c2b_private.c2b_audit('country.status', 'country', null, null,
    jsonb_build_object('code', c.code, 'from', c.status, 'to', p_status, 'reason', trim(p_reason)));
end $$;

create or replace function public.c2b_country_allowed(p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select status = 'supported' from public.c2b_countries where code = upper(trim(p_code))), false);
$$;
insert into public.c2b_countries (code, name, region, status, launch_priority, status_reason) values
  ('AW', 'Aruba', 'Americas', 'supported', false, null),
  ('AF', 'Afghanistan', 'Asia-Pacific', 'supported', false, null),
  ('AO', 'Angola', 'Africa', 'supported', false, null),
  ('AI', 'Anguilla', 'Americas', 'supported', false, null),
  ('AX', 'Åland Islands', 'Europe', 'supported', false, null),
  ('AL', 'Albania', 'Europe', 'supported', false, null),
  ('AD', 'Andorra', 'Europe', 'supported', false, null),
  ('AE', 'United Arab Emirates', 'Middle East', 'supported', true, null),
  ('AR', 'Argentina', 'Americas', 'supported', false, null),
  ('AM', 'Armenia', 'Asia-Pacific', 'supported', false, null),
  ('AS', 'American Samoa', 'Asia-Pacific', 'supported', false, null),
  ('AQ', 'Antarctica', 'Other', 'supported', false, null),
  ('TF', 'French Southern Territories', 'Other', 'supported', false, null),
  ('AG', 'Antigua and Barbuda', 'Americas', 'supported', false, null),
  ('AU', 'Australia', 'Asia-Pacific', 'supported', false, null),
  ('AT', 'Austria', 'Europe', 'supported', true, null),
  ('AZ', 'Azerbaijan', 'Asia-Pacific', 'supported', false, null),
  ('BI', 'Burundi', 'Africa', 'supported', false, null),
  ('BE', 'Belgium', 'Europe', 'supported', true, null),
  ('BJ', 'Benin', 'Africa', 'supported', false, null),
  ('BQ', 'Bonaire, Sint Eustatius and Saba', 'Americas', 'supported', false, null),
  ('BF', 'Burkina Faso', 'Africa', 'supported', false, null),
  ('BD', 'Bangladesh', 'Asia-Pacific', 'supported', false, null),
  ('BG', 'Bulgaria', 'Europe', 'supported', false, null),
  ('BH', 'Bahrain', 'Middle East', 'supported', false, null),
  ('BS', 'Bahamas', 'Americas', 'supported', false, null),
  ('BA', 'Bosnia and Herzegovina', 'Europe', 'supported', false, null),
  ('BL', 'Saint Barthélemy', 'Americas', 'supported', false, null),
  ('BY', 'Belarus', 'Europe', 'supported', false, null),
  ('BZ', 'Belize', 'Americas', 'supported', false, null),
  ('BM', 'Bermuda', 'Americas', 'supported', false, null),
  ('BO', 'Bolivia', 'Americas', 'supported', false, null),
  ('BR', 'Brazil', 'Americas', 'supported', false, null),
  ('BB', 'Barbados', 'Americas', 'supported', false, null),
  ('BN', 'Brunei Darussalam', 'Asia-Pacific', 'supported', false, null),
  ('BT', 'Bhutan', 'Asia-Pacific', 'supported', false, null),
  ('BV', 'Bouvet Island', 'Other', 'supported', false, null),
  ('BW', 'Botswana', 'Africa', 'supported', false, null),
  ('CF', 'Central African Republic', 'Africa', 'supported', false, null),
  ('CA', 'Canada', 'Americas', 'supported', false, null),
  ('CC', 'Cocos (Keeling) Islands', 'Asia-Pacific', 'supported', false, null),
  ('CH', 'Switzerland', 'Europe', 'supported', false, null),
  ('CL', 'Chile', 'Americas', 'supported', false, null),
  ('CN', 'China', 'Asia-Pacific', 'supported', false, null),
  ('CI', 'Côte d''Ivoire', 'Africa', 'supported', false, null),
  ('CM', 'Cameroon', 'Africa', 'supported', false, null),
  ('CD', 'Congo, The Democratic Republic of the', 'Africa', 'supported', false, null),
  ('CG', 'Congo', 'Africa', 'supported', false, null),
  ('CK', 'Cook Islands', 'Asia-Pacific', 'supported', false, null),
  ('CO', 'Colombia', 'Americas', 'supported', false, null),
  ('KM', 'Comoros', 'Africa', 'supported', false, null),
  ('CV', 'Cabo Verde', 'Africa', 'supported', false, null),
  ('CR', 'Costa Rica', 'Americas', 'supported', false, null),
  ('CU', 'Cuba', 'Americas', 'restricted', false, 'Comprehensive sanctions'),
  ('CW', 'Curaçao', 'Americas', 'supported', false, null),
  ('CX', 'Christmas Island', 'Asia-Pacific', 'supported', false, null),
  ('KY', 'Cayman Islands', 'Americas', 'supported', false, null),
  ('CY', 'Cyprus', 'Asia-Pacific', 'supported', false, null),
  ('CZ', 'Czechia', 'Europe', 'supported', false, null),
  ('DE', 'Germany', 'Europe', 'supported', true, null),
  ('DJ', 'Djibouti', 'Africa', 'supported', false, null),
  ('DM', 'Dominica', 'Americas', 'supported', false, null),
  ('DK', 'Denmark', 'Europe', 'supported', false, null),
  ('DO', 'Dominican Republic', 'Americas', 'supported', false, null),
  ('DZ', 'Algeria', 'Africa', 'supported', false, null),
  ('EC', 'Ecuador', 'Americas', 'supported', false, null),
  ('EG', 'Egypt', 'Africa', 'supported', false, null),
  ('ER', 'Eritrea', 'Africa', 'supported', false, null),
  ('EH', 'Western Sahara', 'Africa', 'supported', false, null),
  ('ES', 'Spain', 'Europe', 'supported', false, null),
  ('EE', 'Estonia', 'Europe', 'supported', false, null),
  ('ET', 'Ethiopia', 'Africa', 'supported', false, null),
  ('FI', 'Finland', 'Europe', 'supported', false, null),
  ('FJ', 'Fiji', 'Asia-Pacific', 'supported', false, null),
  ('FK', 'Falkland Islands (Malvinas)', 'Americas', 'supported', false, null),
  ('FR', 'France', 'Europe', 'supported', true, null),
  ('FO', 'Faroe Islands', 'Europe', 'supported', false, null),
  ('FM', 'Micronesia, Federated States of', 'Asia-Pacific', 'supported', false, null),
  ('GA', 'Gabon', 'Africa', 'supported', false, null),
  ('GB', 'United Kingdom', 'United Kingdom', 'supported', true, null),
  ('GE', 'Georgia', 'Asia-Pacific', 'supported', false, null),
  ('GG', 'Guernsey', 'Europe', 'supported', false, null),
  ('GH', 'Ghana', 'Africa', 'supported', false, null),
  ('GI', 'Gibraltar', 'Europe', 'supported', false, null),
  ('GN', 'Guinea', 'Africa', 'supported', false, null),
  ('GP', 'Guadeloupe', 'Americas', 'supported', false, null),
  ('GM', 'Gambia', 'Africa', 'supported', false, null),
  ('GW', 'Guinea-Bissau', 'Africa', 'supported', false, null),
  ('GQ', 'Equatorial Guinea', 'Africa', 'supported', false, null),
  ('GR', 'Greece', 'Europe', 'supported', false, null),
  ('GD', 'Grenada', 'Americas', 'supported', false, null),
  ('GL', 'Greenland', 'Americas', 'supported', false, null),
  ('GT', 'Guatemala', 'Americas', 'supported', false, null),
  ('GF', 'French Guiana', 'Americas', 'supported', false, null),
  ('GU', 'Guam', 'Asia-Pacific', 'supported', false, null),
  ('GY', 'Guyana', 'Americas', 'supported', false, null),
  ('HK', 'Hong Kong', 'Asia-Pacific', 'supported', false, null),
  ('HM', 'Heard Island and McDonald Islands', 'Other', 'supported', false, null),
  ('HN', 'Honduras', 'Americas', 'supported', false, null),
  ('HR', 'Croatia', 'Europe', 'supported', false, null),
  ('HT', 'Haiti', 'Americas', 'supported', false, null),
  ('HU', 'Hungary', 'Europe', 'supported', false, null),
  ('ID', 'Indonesia', 'Asia-Pacific', 'supported', false, null),
  ('IM', 'Isle of Man', 'Europe', 'supported', false, null),
  ('IN', 'India', 'Asia-Pacific', 'supported', false, null),
  ('IO', 'British Indian Ocean Territory', 'Asia-Pacific', 'supported', false, null),
  ('IE', 'Ireland', 'Europe', 'supported', false, null),
  ('IR', 'Iran', 'Middle East', 'restricted', false, 'Comprehensive sanctions; FATF call for action'),
  ('IQ', 'Iraq', 'Middle East', 'supported', false, null),
  ('IS', 'Iceland', 'Europe', 'supported', false, null),
  ('IL', 'Israel', 'Middle East', 'supported', false, null),
  ('IT', 'Italy', 'Europe', 'supported', true, null),
  ('JM', 'Jamaica', 'Americas', 'supported', false, null),
  ('JE', 'Jersey', 'Europe', 'supported', false, null),
  ('JO', 'Jordan', 'Middle East', 'supported', false, null),
  ('JP', 'Japan', 'Asia-Pacific', 'supported', false, null),
  ('KZ', 'Kazakhstan', 'Asia-Pacific', 'supported', false, null),
  ('KE', 'Kenya', 'Africa', 'supported', false, null),
  ('KG', 'Kyrgyzstan', 'Asia-Pacific', 'supported', false, null),
  ('KH', 'Cambodia', 'Asia-Pacific', 'supported', false, null),
  ('KI', 'Kiribati', 'Asia-Pacific', 'supported', false, null),
  ('KN', 'Saint Kitts and Nevis', 'Americas', 'supported', false, null),
  ('KR', 'South Korea', 'Asia-Pacific', 'supported', false, null),
  ('KW', 'Kuwait', 'Middle East', 'supported', false, null),
  ('LA', 'Laos', 'Asia-Pacific', 'supported', false, null),
  ('LB', 'Lebanon', 'Middle East', 'supported', false, null),
  ('LR', 'Liberia', 'Africa', 'supported', false, null),
  ('LY', 'Libya', 'Africa', 'supported', false, null),
  ('LC', 'Saint Lucia', 'Americas', 'supported', false, null),
  ('LI', 'Liechtenstein', 'Europe', 'supported', false, null),
  ('LK', 'Sri Lanka', 'Asia-Pacific', 'supported', false, null),
  ('LS', 'Lesotho', 'Africa', 'supported', false, null),
  ('LT', 'Lithuania', 'Europe', 'supported', false, null),
  ('LU', 'Luxembourg', 'Europe', 'supported', false, null),
  ('LV', 'Latvia', 'Europe', 'supported', false, null),
  ('MO', 'Macao', 'Asia-Pacific', 'supported', false, null),
  ('MF', 'Saint Martin (French part)', 'Americas', 'supported', false, null),
  ('MA', 'Morocco', 'Africa', 'supported', false, null),
  ('MC', 'Monaco', 'Europe', 'supported', false, null),
  ('MD', 'Moldova', 'Europe', 'supported', false, null),
  ('MG', 'Madagascar', 'Africa', 'supported', false, null),
  ('MV', 'Maldives', 'Asia-Pacific', 'supported', false, null),
  ('MX', 'Mexico', 'Americas', 'supported', false, null),
  ('MH', 'Marshall Islands', 'Asia-Pacific', 'supported', false, null),
  ('MK', 'North Macedonia', 'Europe', 'supported', false, null),
  ('ML', 'Mali', 'Africa', 'supported', false, null),
  ('MT', 'Malta', 'Europe', 'supported', false, null),
  ('MM', 'Myanmar', 'Asia-Pacific', 'restricted', false, 'FATF call for action'),
  ('ME', 'Montenegro', 'Europe', 'supported', false, null),
  ('MN', 'Mongolia', 'Asia-Pacific', 'supported', false, null),
  ('MP', 'Northern Mariana Islands', 'Asia-Pacific', 'supported', false, null),
  ('MZ', 'Mozambique', 'Africa', 'supported', false, null),
  ('MR', 'Mauritania', 'Africa', 'supported', false, null),
  ('MS', 'Montserrat', 'Americas', 'supported', false, null),
  ('MQ', 'Martinique', 'Americas', 'supported', false, null),
  ('MU', 'Mauritius', 'Africa', 'supported', false, null),
  ('MW', 'Malawi', 'Africa', 'supported', false, null),
  ('MY', 'Malaysia', 'Asia-Pacific', 'supported', false, null),
  ('YT', 'Mayotte', 'Africa', 'supported', false, null),
  ('NA', 'Namibia', 'Africa', 'supported', false, null),
  ('NC', 'New Caledonia', 'Asia-Pacific', 'supported', false, null),
  ('NE', 'Niger', 'Africa', 'supported', false, null),
  ('NF', 'Norfolk Island', 'Asia-Pacific', 'supported', false, null),
  ('NG', 'Nigeria', 'Africa', 'supported', false, null),
  ('NI', 'Nicaragua', 'Americas', 'supported', false, null),
  ('NU', 'Niue', 'Asia-Pacific', 'supported', false, null),
  ('NL', 'Netherlands', 'Europe', 'supported', true, null),
  ('NO', 'Norway', 'Europe', 'supported', false, null),
  ('NP', 'Nepal', 'Asia-Pacific', 'supported', false, null),
  ('NR', 'Nauru', 'Asia-Pacific', 'supported', false, null),
  ('NZ', 'New Zealand', 'Asia-Pacific', 'supported', false, null),
  ('OM', 'Oman', 'Middle East', 'supported', false, null),
  ('PK', 'Pakistan', 'Asia-Pacific', 'supported', false, null),
  ('PA', 'Panama', 'Americas', 'supported', false, null),
  ('PN', 'Pitcairn', 'Asia-Pacific', 'supported', false, null),
  ('PE', 'Peru', 'Americas', 'supported', false, null),
  ('PH', 'Philippines', 'Asia-Pacific', 'supported', false, null),
  ('PW', 'Palau', 'Asia-Pacific', 'supported', false, null),
  ('PG', 'Papua New Guinea', 'Asia-Pacific', 'supported', false, null),
  ('PL', 'Poland', 'Europe', 'supported', false, null),
  ('PR', 'Puerto Rico', 'Americas', 'supported', false, null),
  ('KP', 'North Korea', 'Asia-Pacific', 'restricted', false, 'Comprehensive sanctions; FATF call for action'),
  ('PT', 'Portugal', 'Europe', 'supported', false, null),
  ('PY', 'Paraguay', 'Americas', 'supported', false, null),
  ('PS', 'Palestine, State of', 'Middle East', 'supported', false, null),
  ('PF', 'French Polynesia', 'Asia-Pacific', 'supported', false, null),
  ('QA', 'Qatar', 'Middle East', 'supported', false, null),
  ('RE', 'Réunion', 'Africa', 'supported', false, null),
  ('RO', 'Romania', 'Europe', 'supported', false, null),
  ('RU', 'Russian Federation', 'Europe', 'supported', false, null),
  ('RW', 'Rwanda', 'Africa', 'supported', false, null),
  ('SA', 'Saudi Arabia', 'Middle East', 'supported', false, null),
  ('SD', 'Sudan', 'Africa', 'supported', false, null),
  ('SN', 'Senegal', 'Africa', 'supported', false, null),
  ('SG', 'Singapore', 'Asia-Pacific', 'supported', false, null),
  ('GS', 'South Georgia and the South Sandwich Islands', 'Americas', 'supported', false, null),
  ('SH', 'Saint Helena, Ascension and Tristan da Cunha', 'Africa', 'supported', false, null),
  ('SJ', 'Svalbard and Jan Mayen', 'Europe', 'supported', false, null),
  ('SB', 'Solomon Islands', 'Asia-Pacific', 'supported', false, null),
  ('SL', 'Sierra Leone', 'Africa', 'supported', false, null),
  ('SV', 'El Salvador', 'Americas', 'supported', false, null),
  ('SM', 'San Marino', 'Europe', 'supported', false, null),
  ('SO', 'Somalia', 'Africa', 'supported', false, null),
  ('PM', 'Saint Pierre and Miquelon', 'Americas', 'supported', false, null),
  ('RS', 'Serbia', 'Europe', 'supported', false, null),
  ('SS', 'South Sudan', 'Africa', 'supported', false, null),
  ('ST', 'Sao Tome and Principe', 'Africa', 'supported', false, null),
  ('SR', 'Suriname', 'Americas', 'supported', false, null),
  ('SK', 'Slovakia', 'Europe', 'supported', false, null),
  ('SI', 'Slovenia', 'Europe', 'supported', false, null),
  ('SE', 'Sweden', 'Europe', 'supported', false, null),
  ('SZ', 'Eswatini', 'Africa', 'supported', false, null),
  ('SX', 'Sint Maarten (Dutch part)', 'Americas', 'supported', false, null),
  ('SC', 'Seychelles', 'Africa', 'supported', false, null),
  ('SY', 'Syria', 'Middle East', 'restricted', false, 'Comprehensive sanctions'),
  ('TC', 'Turks and Caicos Islands', 'Americas', 'supported', false, null),
  ('TD', 'Chad', 'Africa', 'supported', false, null),
  ('TG', 'Togo', 'Africa', 'supported', false, null),
  ('TH', 'Thailand', 'Asia-Pacific', 'supported', false, null),
  ('TJ', 'Tajikistan', 'Asia-Pacific', 'supported', false, null),
  ('TK', 'Tokelau', 'Asia-Pacific', 'supported', false, null),
  ('TM', 'Turkmenistan', 'Asia-Pacific', 'supported', false, null),
  ('TL', 'Timor-Leste', 'Asia-Pacific', 'supported', false, null),
  ('TO', 'Tonga', 'Asia-Pacific', 'supported', false, null),
  ('TT', 'Trinidad and Tobago', 'Americas', 'supported', false, null),
  ('TN', 'Tunisia', 'Africa', 'supported', false, null),
  ('TR', 'Türkiye', 'Asia-Pacific', 'supported', false, null),
  ('TV', 'Tuvalu', 'Asia-Pacific', 'supported', false, null),
  ('TW', 'Taiwan', 'Asia-Pacific', 'supported', false, null),
  ('TZ', 'Tanzania', 'Africa', 'supported', false, null),
  ('UG', 'Uganda', 'Africa', 'supported', false, null),
  ('UA', 'Ukraine', 'Europe', 'supported', false, null),
  ('UM', 'United States Minor Outlying Islands', 'Asia-Pacific', 'supported', false, null),
  ('UY', 'Uruguay', 'Americas', 'supported', false, null),
  ('US', 'United States', 'Americas', 'supported', false, null),
  ('UZ', 'Uzbekistan', 'Asia-Pacific', 'supported', false, null),
  ('VA', 'Holy See (Vatican City State)', 'Europe', 'supported', false, null),
  ('VC', 'Saint Vincent and the Grenadines', 'Americas', 'supported', false, null),
  ('VE', 'Venezuela', 'Americas', 'supported', false, null),
  ('VG', 'Virgin Islands, British', 'Americas', 'supported', false, null),
  ('VI', 'Virgin Islands, U.S.', 'Americas', 'supported', false, null),
  ('VN', 'Vietnam', 'Asia-Pacific', 'supported', false, null),
  ('VU', 'Vanuatu', 'Asia-Pacific', 'supported', false, null),
  ('WF', 'Wallis and Futuna', 'Asia-Pacific', 'supported', false, null),
  ('WS', 'Samoa', 'Asia-Pacific', 'supported', false, null),
  ('YE', 'Yemen', 'Middle East', 'supported', false, null),
  ('ZA', 'South Africa', 'Africa', 'supported', false, null),
  ('ZM', 'Zambia', 'Africa', 'supported', false, null),
  ('ZW', 'Zimbabwe', 'Africa', 'supported', false, null)
on conflict (code) do nothing;

-- ======================================================================
-- 6. Grants: internal helpers stay private; RPCs for signed-in users only.
-- ======================================================================
revoke all on all functions in schema c2b_private from public, anon, authenticated;
revoke execute on function public.c2b_my_staff_roles(), public.c2b_admin_grant_staff_role(text, text), public.c2b_admin_revoke_staff_role(uuid, text),
  public.c2b_compute_fees(uuid, text, numeric, text), public.c2b_admin_propose_fee_schedule(uuid, numeric, numeric, numeric, boolean, text),
  public.c2b_admin_decide_fee_schedule(uuid, boolean), public.c2b_admin_upsert_category(text, text, text, boolean, int),
  public.c2b_admin_set_country_status(text, text, text), public.c2b_country_allowed(text) from public, anon;
grant execute on function public.c2b_my_staff_roles(), public.c2b_admin_grant_staff_role(text, text), public.c2b_admin_revoke_staff_role(uuid, text),
  public.c2b_compute_fees(uuid, text, numeric, text), public.c2b_admin_propose_fee_schedule(uuid, numeric, numeric, numeric, boolean, text),
  public.c2b_admin_decide_fee_schedule(uuid, boolean), public.c2b_admin_upsert_category(text, text, text, boolean, int),
  public.c2b_admin_set_country_status(text, text, text), public.c2b_country_allowed(text) to authenticated;
grant select on public.c2b_assets, public.c2b_countries to anon;
grant select on public.c2b_assets, public.c2b_countries, public.c2b_payment_categories, public.c2b_state_transitions,
  public.c2b_state_events, public.c2b_staff_roles, public.c2b_fee_schedules, public.c2b_fee_schedule_changes to authenticated;
revoke insert, update, delete, truncate on public.c2b_assets, public.c2b_countries, public.c2b_payment_categories, public.c2b_state_transitions,
  public.c2b_state_events, public.c2b_staff_roles, public.c2b_fee_schedules, public.c2b_fee_schedule_changes from anon, authenticated;
