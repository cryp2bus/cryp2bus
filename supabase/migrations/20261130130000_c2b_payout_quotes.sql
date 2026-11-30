-- Supplier payment to a bank account: the supplier receives exactly the invoice amount in fiat,
-- the fee comes on top, the client sends crypto worth the total ("payout" quote mode).
create or replace function public.c2b_quote_numbers(p_kind text, p_amount numeric, p_unit text, p_rate numeric, p_fee_pct numeric, p_spread_pct numeric,
  out price numeric, out asset_amount numeric, out fiat_amount numeric, out fee_amount numeric, out total_fiat numeric)
language plpgsql immutable set search_path = '' as $$
declare f numeric := p_fee_pct / 100; s numeric := p_spread_pct / 100;
begin
  price := case when p_kind in ('sell', 'payout') then p_rate * (1 - s) else p_rate * (1 + s) end;
  if p_kind = 'payout' then
    fiat_amount := round(p_amount, 2);
    fee_amount := round(fiat_amount * f, 2);
    total_fiat := fiat_amount + fee_amount;
    asset_amount := round(total_fiat / price, 8);
  elsif p_unit = 'asset' then
    asset_amount := p_amount;
    fiat_amount := round(p_amount * price, 2);
    fee_amount := round(fiat_amount * f, 2);
    total_fiat := case when p_kind = 'sell' then fiat_amount - fee_amount else fiat_amount + fee_amount end;
  elsif p_kind = 'sell' then
    fiat_amount := round(p_amount, 2);
    asset_amount := round(p_amount / price, 8);
    fee_amount := round(fiat_amount * f, 2);
    total_fiat := fiat_amount - fee_amount;
  else
    total_fiat := round(p_amount, 2);
    fiat_amount := round(p_amount / (1 + f), 2);
    fee_amount := total_fiat - fiat_amount;
    asset_amount := round(fiat_amount / price, 8);
  end if;
end $$;

create or replace function public.c2b_request_mode(r public.c2b_requests) returns text
language sql stable security definer set search_path = '' as $$
  select case when r.kind = 'payment' and exists (select 1 from public.c2b_beneficiaries b where b.id = r.beneficiary_id and b.kind = 'iban')
              then 'payout' else r.kind end;
$$;
revoke execute on function public.c2b_request_mode(public.c2b_requests) from public, anon, authenticated;

create or replace function public.c2b_admin_quote_request(p_request uuid, p_rate numeric, p_fee_pct numeric, p_spread_pct numeric, p_valid_minutes int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.c2b_requests; fs public.c2b_fee_settings; q record; v_until timestamptz;
begin
  perform public.c2b_require_admin();
  select * into r from public.c2b_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if public.c2b_owns_company(r.company_id::text) then raise exception 'You cannot quote your own company''s request' using errcode = '42501'; end if;
  if not (r.status = 'pending' or (r.status = 'quoted' and r.quote_valid_until < now())) then raise exception 'Only pending requests or expired quotes can be quoted'; end if;
  select * into fs from public.c2b_fee_settings where id = 1;
  if p_rate is null or p_rate <= 0 then raise exception 'Enter the rate'; end if;
  if p_fee_pct < fs.min_fee_pct then raise exception 'Fee is below the minimum of % percent', fs.min_fee_pct; end if;
  if p_fee_pct > 10 or p_spread_pct < 0 or p_spread_pct > 10 then raise exception 'Fee and spread must be between 0 and 10%%'; end if;
  select * into q from public.c2b_quote_numbers(public.c2b_request_mode(r), r.amount, r.amount_unit, p_rate, p_fee_pct, p_spread_pct);
  v_until := now() + make_interval(mins => coalesce(p_valid_minutes, fs.quote_validity_minutes));
  update public.c2b_requests set status = 'quoted', quote_rate = p_rate, quote_fee_pct = p_fee_pct, quote_spread_pct = p_spread_pct,
         quote_price = q.price, quote_asset_amount = q.asset_amount, quote_fiat_amount = q.fiat_amount, quote_fee_amount = q.fee_amount,
         quote_total_fiat = q.total_fiat, quote_valid_until = v_until, quoted_by = auth.uid(), quoted_at = now(), updated_at = now()
   where id = r.id;
  perform public.c2b_audit('request.quoted', 'request', r.id, r.company_id,
    jsonb_build_object('ref', r.ref, 'rate', p_rate, 'fee_pct', p_fee_pct, 'spread_pct', p_spread_pct, 'total_fiat', q.total_fiat, 'valid_until', v_until));
  perform public.c2b_notify('client', r.company_id, 'request.quoted', 'Your quote for ' || r.ref || ' is ready',
    'Open the cabinet to review and accept the quote before ' || to_char(v_until at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC.', r.id);
end $$;

-- Bank payouts to suppliers are entered in the invoice currency.
create or replace function public.c2b_payment_unit_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind = 'payment' and new.network = '' and new.amount_unit <> 'fiat' then
    raise exception 'For a bank payment enter the invoice amount in %', new.fiat;
  end if;
  return new;
end $$;
create trigger c2b_payment_unit_guard before insert on public.c2b_requests for each row execute function public.c2b_payment_unit_guard();
