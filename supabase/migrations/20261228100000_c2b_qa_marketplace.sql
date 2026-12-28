-- QA wave 1, marketplace (V02, V09).
-- V02: seller_instructions records who owns the seller's payout account (holder_name, is_own),
--      so the trade room can say "account of <holder> (third party)" instead of "your account".
--      Existing trades are backfilled from the order's payout account.
-- V09: mp_my_offers() lets a buyer read the order ref and asset of their own offers even when the
--      order is no longer readable for them (RLS mp_orders_read hides closed orders from buyers).
--      Only those two order fields are exposed, and only for offers of the caller's own company.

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
      'receive_fiat', round(f.amount * f.rate, 2), 'receive_currency', o.fiat, 'receive_account', sb.label,
      'holder_name', sb.holder_name, 'is_own', sb.is_own),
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

update public.mp_trades t
   set seller_instructions = t.seller_instructions || jsonb_build_object('holder_name', b.holder_name, 'is_own', b.is_own)
  from public.mp_orders o, public.c2b_beneficiaries b
 where o.id = t.order_id and b.id = o.payout_account_id
   and not (t.seller_instructions ? 'is_own');

create or replace function public.mp_my_offers()
returns table (
  id uuid, order_id uuid, buyer_company_id uuid, amount numeric, rate numeric, payout_account_id uuid,
  note text, expires_at timestamptz, status text, created_at timestamptz, updated_at timestamptz,
  order_ref text, order_asset text, order_network text, order_fiat text
)
language sql stable security definer set search_path = '' as $$
  select f.id, f.order_id, f.buyer_company_id, f.amount, f.rate, f.payout_account_id,
         f.note, f.expires_at, f.status, f.created_at, f.updated_at,
         o.ref, o.asset, o.network, o.fiat
    from public.mp_offers f
    join public.mp_orders o on o.id = f.order_id
   where f.buyer_company_id = public.mp_my_company()
   order by f.created_at desc
   limit 100;
$$;
revoke all on function public.mp_my_offers() from public, anon;
grant execute on function public.mp_my_offers() to authenticated;
