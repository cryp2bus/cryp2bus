-- QA report 15 Dec 2026: server-side guards.
--  * a receiving wallet must be on a network that carries the requested crypto (buy, supplier payment to a wallet)
--  * amounts must be > 0 and within the stored precision (asset precision for crypto amounts, 8 decimals for fiat amounts)
--  * quote validity must be a whole number of minutes 1..1440; quote totals must be above zero
--  * execution and its confirmation are on hold while a dispute on the request is open
--  * marketplace orders: network must carry the asset
--  * colleague invitation e-mail uses the sign-up link of this environment (TEST link on TEST)
--  * rate-limit refusals say at what time the next attempt is possible

create or replace function c2b_private.c2b_network_ok(p_asset text, p_network text) returns boolean
language sql immutable set search_path = '' as $$
  select case upper(coalesce(p_asset, ''))
    when 'BTC' then coalesce(p_network, '') in ('Bitcoin', 'Other')
    when 'ETH' then coalesce(p_network, '') in ('Ethereum (ERC-20)', 'Other')
    when 'USDT' then coalesce(p_network, '') in ('Ethereum (ERC-20)', 'Tron (TRC-20)', 'Polygon', 'Solana', 'Other')
    when 'USDC' then coalesce(p_network, '') in ('Ethereum (ERC-20)', 'Tron (TRC-20)', 'Polygon', 'Solana', 'Other')
    else true end;
$$;
revoke all on function c2b_private.c2b_network_ok(text, text) from public, anon;

CREATE OR REPLACE FUNCTION public.c2b_create_request(p_kind text, p_asset text, p_fiat text, p_amount numeric, p_amount_unit text, p_beneficiary uuid, p_note text DEFAULT ''::text, p_invoice_path text DEFAULT NULL::text, p_invoice_name text DEFAULT NULL::text, p_invoice_number text DEFAULT ''::text, p_invoice_date date DEFAULT NULL::date)
 RETURNS c2b_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.c2b_companies; b public.c2b_beneficiaries; r public.c2b_requests;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  perform c2b_private.c2b_hit('request', 20, interval '1 hour');
  select * into c from public.c2b_companies where id = c2b_private.c2b_my_company_for(array['admin', 'trader']);
  if c.id is null or c.status <> 'approved' then raise exception 'Company must be approved before requests can be made' using errcode = '42501'; end if;
  select * into b from public.c2b_beneficiaries where id = p_beneficiary and company_id = c.id;
  if b.id is null or b.status <> 'approved' then raise exception 'Choose an approved beneficiary' using errcode = '42501'; end if;
  if p_kind = 'buy' and b.kind <> 'wallet' then raise exception 'Buying crypto needs a receiving wallet'; end if;
  if p_kind = 'sell' and b.kind <> 'iban' then raise exception 'Selling crypto needs a bank account for the payout'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount greater than zero' using errcode = '22023'; end if;
  if p_amount_unit = 'asset' then
    if round(p_amount, c2b_private.c2b_asset_decimals(p_asset)) <> p_amount then
      raise exception 'The amount has more than % decimal places for %', c2b_private.c2b_asset_decimals(p_asset), upper(p_asset) using errcode = '22023';
    end if;
  elsif round(p_amount, 8) <> p_amount then
    raise exception 'The amount can have at most 8 decimal places' using errcode = '22023';
  end if;
  if b.kind = 'wallet' and not c2b_private.c2b_network_ok(p_asset, b.network) then
    raise exception 'The selected wallet is on %, which cannot receive %. Choose a wallet on a network that carries %.', b.network, upper(p_asset), upper(p_asset) using errcode = '22023';
  end if;
  if p_kind = 'payment' then
    if p_invoice_path is null then raise exception 'Attach the invoice'; end if;
    if p_invoice_path not like c.id::text || '/%'
       or not exists (select 1 from storage.objects o where o.bucket_id = 'c2b-invoices' and o.name = p_invoice_path) then
      raise exception 'Invoice file not found';
    end if;
    if exists (select 1 from public.c2b_requests x where x.invoice_path = p_invoice_path) then raise exception 'This invoice file is already attached to a request'; end if;
  elsif p_invoice_path is not null then
    raise exception 'Invoices can only be attached to supplier payments';
  end if;
  insert into public.c2b_requests (company_id, created_by, kind, asset, fiat, amount, amount_unit, destination, network, beneficiary, note,
                                   beneficiary_id, invoice_path, invoice_name, invoice_number, invoice_date)
  values (c.id, auth.uid(), p_kind, p_asset, p_fiat, p_amount, p_amount_unit,
          case when b.kind = 'iban' then b.iban else b.address end, b.network, b.holder_name, trim(coalesce(p_note, '')),
          b.id, p_invoice_path, left(p_invoice_name, 200), trim(coalesce(p_invoice_number, '')), p_invoice_date)
  returning * into r;
  perform c2b_private.c2b_audit('request.created', 'request', r.id, c.id,
    jsonb_build_object('ref', r.ref, 'kind', r.kind, 'asset', r.asset, 'fiat', r.fiat, 'amount', r.amount, 'unit', r.amount_unit, 'beneficiary', b.label));
  perform c2b_private.c2b_notify('admins', c.id, 'request.created', 'New request ' || r.ref,
    c.legal_name || ' sent ' || r.kind || ' ' || trim_scale(r.amount) || ' ' || case when r.amount_unit = 'asset' then r.asset else r.fiat end || '. Quote it in Back office → Requests.', r.id);
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_quote_request(p_request uuid, p_rate numeric, p_fee_pct numeric, p_spread_pct numeric, p_valid_minutes integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests; fs public.c2b_fee_settings; q record; v_until timestamptz;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot quote your own company''s request' using errcode = '42501'; end if;
  if not (r.status = 'pending' or (r.status = 'quoted' and r.quote_valid_until < now())) then raise exception 'Only pending requests or expired quotes can be quoted'; end if;
  select * into fs from public.c2b_fee_settings where id = 1;
  if p_rate is null or p_rate <= 0 then raise exception 'Enter the rate'; end if;
  if p_fee_pct < fs.min_fee_pct then raise exception 'Fee is below the minimum of % percent', fs.min_fee_pct; end if;
  if p_fee_pct > 10 or p_spread_pct < 0 or p_spread_pct > 10 then raise exception 'Fee and spread must be between 0 and 10%%'; end if;
  select * into q from public.c2b_quote_numbers(c2b_private.c2b_request_mode(r), r.amount, r.amount_unit, p_rate, p_fee_pct, p_spread_pct);
  if p_valid_minutes is not null and (p_valid_minutes < 1 or p_valid_minutes > 1440) then
    raise exception 'The validity must be between 1 and 1440 minutes' using errcode = '22023';
  end if;
  v_until := now() + make_interval(mins => coalesce(p_valid_minutes, fs.quote_validity_minutes));
  if coalesce(q.total_fiat, 0) <= 0 or coalesce(q.fiat_amount, 0) <= 0 or coalesce(q.asset_amount, 0) <= 0 then
    raise exception 'The quote total rounds to zero. Check the rate and the amount.' using errcode = '22023';
  end if;
  update public.c2b_requests set status = 'quoted', quote_rate = p_rate, quote_fee_pct = p_fee_pct, quote_spread_pct = p_spread_pct,
         quote_price = q.price, quote_asset_amount = q.asset_amount, quote_fiat_amount = q.fiat_amount, quote_fee_amount = q.fee_amount,
         quote_total_fiat = q.total_fiat, quote_valid_until = v_until, quoted_by = auth.uid(), quoted_at = now(), updated_at = now()
   where id = r.id;
  perform c2b_private.c2b_audit('request.quoted', 'request', r.id, r.company_id,
    jsonb_build_object('ref', r.ref, 'rate', p_rate, 'fee_pct', p_fee_pct, 'spread_pct', p_spread_pct, 'total_fiat', q.total_fiat, 'valid_until', v_until));
  perform c2b_private.c2b_notify('client', r.company_id, 'request.quoted', 'Your quote for ' || r.ref || ' is ready',
    'Open the cabinet to review and accept the quote before ' || to_char(v_until at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC.', r.id);
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_prepare_execution(p_request uuid, p_tx_reference text, p_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if r.status <> 'accepted' then raise exception 'Only requests with an accepted quote can be executed'; end if;
  if exists (select 1 from public.c2b_disputes d where d.request_id = r.id and d.status in ('open', 'resolution_proposed')) then
    raise exception 'A dispute is open for this request. Resolve the dispute before executing it.' using errcode = '55000';
  end if;
  if char_length(trim(coalesce(p_tx_reference, ''))) < 4 then raise exception 'Enter the transaction hash or bank reference'; end if;
  update public.c2b_requests
     set status = 'awaiting_confirmation', tx_reference = trim(p_tx_reference), execution_note = nullif(trim(coalesce(p_note, '')), ''),
         prepared_by = auth.uid(), prepared_at = now(), updated_at = now()
   where id = r.id;
  perform c2b_private.c2b_audit('request.execution_recorded', 'request', r.id, r.company_id, jsonb_build_object('ref', r.ref, 'tx_reference', trim(p_tx_reference)));
  perform c2b_private.c2b_notify('admins', r.company_id, 'request.awaiting_confirmation', 'Second admin needed: ' || r.ref,
    'An execution was recorded and needs confirmation by a different admin.', r.id);
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_admin_confirm_execution(p_request uuid, p_approve boolean, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.c2b_requests;
begin
  perform c2b_private.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'awaiting_confirmation' then raise exception 'Nothing to confirm'; end if;
  if r.prepared_by = auth.uid() then raise exception 'A second admin must confirm this execution' using errcode = '42501'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot process your own company''s request' using errcode = '42501'; end if;
  if p_approve then
  if exists (select 1 from public.c2b_disputes d where d.request_id = r.id and d.status in ('open', 'resolution_proposed')) then
    raise exception 'A dispute is open for this request. Resolve the dispute before executing it.' using errcode = '55000';
  end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.c2b_invite_member(p_email text, p_role text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_company uuid; c public.c2b_companies; v_email text := lower(trim(coalesce(p_email, ''))); v_id uuid;
begin
  if not public.c2b_aal_ok() then raise exception 'Second factor required' using errcode = '42501'; end if;
  v_company := c2b_private.c2b_my_company_for(array['admin']);
  perform c2b_private.c2b_hit('invite', 20, interval '1 day');
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(v_email) > 200 then raise exception 'Enter a valid email address'; end if;
  if p_role is null or p_role not in ('admin', 'trader', 'viewer') then raise exception 'Choose a role'; end if;
  if exists (select 1 from public.c2b_members m where m.company_id = v_company and m.email = v_email) then
    raise exception 'This person is already a member';
  end if;
  if exists (select 1 from public.c2b_invites i where i.company_id = v_company and i.email = v_email and i.status = 'pending') then
    raise exception 'An invitation to this email is already pending';
  end if;
  if (select count(*) from public.c2b_members m where m.company_id = v_company)
     + (select count(*) from public.c2b_invites i where i.company_id = v_company and i.status = 'pending') >= 25 then
    raise exception 'A company can have up to 25 members';
  end if;
  select * into c from public.c2b_companies where id = v_company;
  insert into public.c2b_invites (company_id, company_name, email, role, invited_by, invited_by_email)
  values (v_company, c.legal_name, v_email, p_role, auth.uid(), coalesce(auth.jwt()->>'email', ''))
  returning id into v_id;
  insert into public.c2b_notifications (audience, to_email, template, subject, body, company_id, entity_id)
  values ('invite', v_email, 'member.invited', 'You are invited to join ' || c.legal_name || ' on Cryp2bus',
    coalesce(auth.jwt()->>'email', 'A colleague') || ' invited you to the ' || c.legal_name || ' business account on Cryp2bus as '
    || p_role || '. Create an account with this email address at ' || c2b_private.c2b_signup_url() || ' (or sign in), then accept the invitation in the cabinet. The invitation expires in 7 days.',
    v_company, v_id);
  perform c2b_private.c2b_audit('member.invited', 'invite', v_id, v_company, jsonb_build_object('email', v_email, 'role', p_role));
  return v_id;
end $function$;


CREATE OR REPLACE FUNCTION public.mp_create_order(p_asset text, p_network text, p_amount numeric, p_fiat text, p_rate numeric, p_payout_account uuid, p_category uuid DEFAULT NULL::uuid, p_pay_window_hours integer DEFAULT 24, p_valid_hours integer DEFAULT 72, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if not c2b_private.c2b_network_ok(p_asset, trim(coalesce(p_network, ''))) then
    raise exception 'The network % does not carry %', p_network, upper(p_asset) using errcode = '22023';
  end if;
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
end $function$;

-- Rate limit: tell the user when the oldest attempt leaves the window.
create or replace function c2b_private.c2b_hit(p_action text, p_max integer, p_window interval)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_retry timestamptz;
begin
  if auth.uid() is null then return; end if;
  if (select count(*) from c2b_private.rate_hits h
       where h.user_id = auth.uid() and h.action = p_action and h.at > now() - p_window) >= p_max then
    select min(h.at) + p_window into v_retry from c2b_private.rate_hits h
     where h.user_id = auth.uid() and h.action = p_action and h.at > now() - p_window;
    raise exception 'Too many attempts. Try again after % UTC (rate limit)', to_char(v_retry at time zone 'UTC', 'DD Mon YYYY HH24:MI') using errcode = '54000';
  end if;
  insert into c2b_private.rate_hits (user_id, action) values (auth.uid(), p_action);
end $function$;
