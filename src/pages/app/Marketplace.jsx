import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useLoad } from '@/components/app/AppAuth';
import { useCompany } from '@/pages/app/ClientPages';
import { useBeneficiaries } from '@/pages/app/ClientMoney';
import { CasePanel, TradeChat, TradeSummary, TradeTimeline, loadTradeRoom } from '@/pages/app/MarketShared';
import { FIAT, NETWORKS, canDo, crypto8, formatDate, formatDateTz, money, priceFmt } from '@/lib/c2b/config';
import { networksFor, parseDecimal, roundHalfUp } from '@/lib/c2b/numbers';
import { errorText, kickNotify, supabase } from '@/lib/c2b/supabase';
import { OFFER_STATUS, ORDER_STATUS, TRADE_STATUS, dueIn, useFeatureFlag } from '@/lib/c2b/marketplace';
import { offerSummary, sellerReceiveAccount, tradeStep } from '@/lib/c2b/tradeStep';

const CRYPTO = ['USDT', 'USDC', 'BTC', 'ETH'];

function useRpc(onDone) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const run = async (fn, args) => {
    setError('');
    setPending(true);
    const { data, error: err } = await supabase.rpc(fn, args);
    setPending(false);
    if (err) { setError(errorText(err)); return null; }
    kickNotify();
    onDone?.(data);
    return data ?? true;
  };
  return { error, pending, run, setError };
}

function Gate({ children }) {
  const on = useFeatureFlag();
  const company = useCompany();
  if (company.loading && !company.data) return <Loading />;
  if (!on) return <Notice tone="muted">The marketplace is not available yet.</Notice>;
  if (company.data?.company?.status !== 'approved') {
    return <Notice tone="amber">The marketplace opens after your company is approved. <Link className="underline" to="/app/company">Open onboarding</Link></Notice>;
  }
  return children(company.data);
}

function MarketNav() {
  return (
    <div className="flex flex-wrap gap-2 text-sm">
      <Link className="rounded-full border border-border px-3 py-1 hover:text-electric" to="/app/market">Board</Link>
      <Link className="rounded-full border border-border px-3 py-1 hover:text-electric" to="/app/market/mine">My orders & offers</Link>
      <Link className="rounded-full border border-border px-3 py-1 hover:text-electric" to="/app/trades">Trades</Link>
    </div>
  );
}

const BETA = 'Pilot. Cryp2bus records every movement manually with two staff members. Legal model of the settlement: to be confirmed by counsel.';

function CreateOrder({ accounts, onDone }) {
  const [f, setF] = useState({ asset: 'USDT', network: 'Ethereum (ERC-20)', amount: '', fiat: 'EUR', rate: '', account: '', payHours: 24, validHours: 72, note: '' });
  const { error, pending, run } = useRpc(onDone);
  const set = (k) => (e) => {
    const value = e.target.value;
    if (k === 'fiat' && value !== f.fiat) {
      const hadRate = Boolean(f.rate);
      setF({ ...f, fiat: value, rate: '' });
      setUnitHint(hadRate ? 'The currency changed to ' + value + '. Enter the price per ' + f.asset + ' in ' + value + ' again.' : '');
      if (fieldErrors.rate) setFieldErrors((prev) => ({ ...prev, rate: '' }));
      return;
    }
    setF({ ...f, [k]: value });
    if (fieldErrors[k]) setFieldErrors((prev) => ({ ...prev, [k]: validateField(k, e.target.value) }));
  };
  const validateField = (k, value) => {
    if (k === 'amount') { const n = parseDecimal(value); return !Number.isFinite(n) || !(n > 0) ? 'Enter an amount greater than zero (digits, dot or comma for decimals).' : ''; }
    if (k === 'rate') { const n = parseDecimal(value); return !Number.isFinite(n) || !(n > 0) ? 'Enter a price greater than zero (digits, dot or comma for decimals).' : ''; }
    if (k === 'account') return value ? '' : 'Choose your bank account for the payment.';
    return '';
  };
  const validateAll = (values) => {
    const errs = {};
    for (const k of ['amount', 'rate', 'account']) { const m = validateField(k, values[k]); if (m) errs[k] = m; }
    return errs;
  };
  const [formError, setFormError] = useState('');
  // V10: validation errors sit next to their field, and the first invalid field gets focus.
  const [fieldErrors, setFieldErrors] = useState({});
  const formRef = useRef(null);
  // V05: changing the crypto clears amount and price; changing the fiat currency clears the price.
  const [unitHint, setUnitHint] = useState('');
  const networks = networksFor(f.asset, NETWORKS);
  const amountN = parseDecimal(f.amount);
  const rateN = parseDecimal(f.rate);
  const ibans = accounts.filter((a) => a.kind === 'iban' && a.status === 'approved');
  return (
    <Card title="Sell crypto">
      <form ref={formRef} className="grid gap-4 sm:grid-cols-2" noValidate onSubmit={(e) => {
        e.preventDefault();
        setFormError('');
        const errs = validateAll(f);
        setFieldErrors(errs);
        const firstBad = ['amount', 'rate', 'account'].find((k) => errs[k]);
        if (firstBad) {
          const el = formRef.current?.querySelector(`#o-${firstBad}`);
          el?.focus();
          el?.scrollIntoView?.({ block: 'center' });
          return;
        }
        if (!networks.includes(f.network)) return setFormError(`Choose a network that carries ${f.asset}.`);
        run('mp_create_order', { p_asset: f.asset, p_network: f.network, p_amount: amountN, p_fiat: f.fiat, p_rate: rateN,
          p_payout_account: f.account, p_category: null, p_pay_window_hours: Number(f.payHours), p_valid_hours: Number(f.validHours), p_note: f.note });
      }}>
        <div className="sm:col-span-2"><FormError message={formError || error} />
          {Object.values(fieldErrors).some(Boolean) ? <FormError message="Check the highlighted fields." /> : null}
        </div>
        <Field id="o-asset" label="Crypto"><SelectInput id="o-asset" value={f.asset} onChange={(e) => {
          const asset = e.target.value;
          const allowed = networksFor(asset, NETWORKS);
          if (asset === f.asset) return;
          const had = Boolean(f.amount || f.rate);
          setF({ ...f, asset, network: allowed.includes(f.network) ? f.network : allowed[0], amount: '', rate: '' });
          setUnitHint(had ? 'The crypto changed to ' + asset + '. Enter the amount in ' + asset + ' and the price per ' + asset + ' again.' : '');
          setFieldErrors((prev) => ({ ...prev, amount: '', rate: '' }));
        }}>{CRYPTO.map((a) => <option key={a}>{a}</option>)}</SelectInput></Field>
        <Field id="o-network" label="Network"><SelectInput id="o-network" value={f.network} onChange={set('network')}>{networks.map((a) => <option key={a}>{a}</option>)}</SelectInput></Field>
        <Field id="o-amount" label="Amount" error={fieldErrors.amount}><TextInput id="o-amount" inputMode="decimal" required error={fieldErrors.amount} value={f.amount} onChange={set('amount')} /></Field>
        <Field id="o-fiat" label="Paid in"><SelectInput id="o-fiat" value={f.fiat} onChange={set('fiat')}>{FIAT.map((a) => <option key={a}>{a}</option>)}</SelectInput></Field>
        <Field id="o-rate" label={`Price per ${f.asset} in ${f.fiat}`} error={fieldErrors.rate}><TextInput id="o-rate" inputMode="decimal" required error={fieldErrors.rate} value={f.rate} onChange={set('rate')} /></Field>
        {unitHint ? <p className="text-xs text-amber-600 sm:col-span-2" role="status" data-testid="order-unit-hint">{unitHint}</p> : null}
        {amountN > 0 && rateN > 0 ? (
          <p className="text-xs text-muted-foreground sm:col-span-2" data-testid="order-preview">
            {crypto8(amountN, f.asset)} × {priceFmt(rateN)} {f.fiat} = {money(roundHalfUp(amountN * rateN, 2), f.fiat)} before fees. Use a dot or a comma for decimals.
          </p>
        ) : null}
        <Field id="o-account" label="Your bank account for the payment" error={fieldErrors.account}>
          <SelectInput id="o-account" required error={fieldErrors.account} value={f.account} onChange={set('account')}>
            <option value="">Choose…</option>
            {ibans.map((a) => <option key={a.id} value={a.id}>{a.label} · {a.iban}</option>)}
          </SelectInput>
        </Field>
        <Field id="o-pay" label="Buyer pays within (hours)"><TextInput id="o-pay" type="number" min={1} max={168} value={f.payHours} onChange={set('payHours')} /></Field>
        <Field id="o-valid" label="Order valid for (hours)"><TextInput id="o-valid" type="number" min={1} max={720} value={f.validHours} onChange={set('validHours')} /></Field>
        <div className="sm:col-span-2"><Field id="o-note" label="Note (optional)"><TextArea id="o-note" maxLength={1000} value={f.note} onChange={set('note')} /></Field></div>
        <div className="sm:col-span-2 flex items-center gap-3">
          <Button type="submit" disabled={pending}>Publish order</Button>
          {!ibans.length ? <span className="text-xs text-muted-foreground">Add and get an IBAN approved first.</span> : null}
        </div>
      </form>
    </Card>
  );
}

function OfferForm({ order, wallets, onDone }) {
  const [account, setAccount] = useState('');
  const [hours, setHours] = useState(24);
  const [note, setNote] = useState('');
  const { error, pending, run } = useRpc(onDone);
  const mine = wallets.filter((w) => w.kind === 'wallet' && w.status === 'approved' && w.network === order.network);
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-border p-3">
      <FormError message={error} />
      <Field id={`w-${order.id}`} label={`Your ${order.network} wallet to receive ${order.asset}`}>
        <SelectInput id={`w-${order.id}`} value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">Choose…</option>
          {mine.map((w) => <option key={w.id} value={w.id}>{w.label} · {w.address}</option>)}
        </SelectInput>
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field id={`h-${order.id}`} label="Offer valid (hours)"><TextInput id={`h-${order.id}`} type="number" min={1} max={168} value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
        <Field id={`n-${order.id}`} label="Note"><TextInput id={`n-${order.id}`} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <Button size="sm" disabled={pending || !account} onClick={() => run('mp_place_offer', { p_order: order.id, p_payout_account: account, p_valid_hours: Number(hours), p_note: note })}>Send offer</Button>
      {!mine.length ? <p className="text-xs text-muted-foreground">You need an approved wallet on {order.network}.</p> : null}
    </div>
  );
}

export function MarketBoard() {
  return <Gate>{(c) => <Board company={c} />}</Gate>;
}

function Board({ company }) {
  const accounts = useBeneficiaries();
  const [creating, setCreating] = useState(false);
  const [offering, setOffering] = useState(null);
  const trade = canDo(company.role, 'trade');
  const board = useLoad(async () => must(await supabase.from('mp_orders').select('*').eq('status', 'published').order('created_at', { ascending: false }).limit(100)));
  // Orders past their expiry are hidden even before the expiry job marks them, and the Buy form is not offered for them.
  const [now, setNow] = useState(() => Date.now());
  const reloadBoard = board.reload;
  useEffect(() => {
    const t = setInterval(() => { setNow(Date.now()); if (document.visibilityState === 'visible') reloadBoard(); }, 30000);
    return () => clearInterval(t);
  }, [reloadBoard]);
  // V57: re-check exactly when the next order expires, and when the tab becomes visible again.
  const boardRows = board.data;
  useEffect(() => {
    const t0 = Date.now();
    const next = (boardRows ?? []).map((o) => new Date(o.expires_at).getTime()).filter((x) => Number.isFinite(x) && x > t0).sort((x, y) => x - y)[0];
    let timer;
    if (next !== undefined) timer = setTimeout(() => setNow(Date.now()), Math.min(next - t0 + 5, 2147483647));
    const onVisible = () => { if (document.visibilityState === 'visible') { setNow(Date.now()); reloadBoard(); } };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [boardRows, now, reloadBoard]);
  const openOrders = (board.data ?? []).filter((o) => new Date(o.expires_at).getTime() > now);
  const openOffer = (o) => {
    if (new Date(o.expires_at).getTime() <= Date.now()) { setOffering(null); setNow(Date.now()); board.reload(); return; }
    setOffering(offering === o.id ? null : o.id);
  };
  return (
    <div className="space-y-6">
      <PageHeading title="Marketplace" subtitle="Buy and sell crypto with other approved companies. Cryp2bus holds the crypto leg and checks every step."
        action={trade ? <Button onClick={() => setCreating((v) => !v)}><Plus className="h-4 w-4" />Sell crypto</Button> : null} />
      <MarketNav />
      <Notice tone="muted">{BETA}</Notice>
      {creating ? <CreateOrder accounts={accounts.data ?? []} onDone={() => { setCreating(false); board.reload(); }} /> : null}
      {board.loading && !board.data ? <Loading /> : board.error ? <FormError message={errorText(board.error)} /> : !openOrders.length ? (
        <Card><p className="text-sm text-muted-foreground">No open orders right now.</p></Card>
      ) : (
        <div className="space-y-3">
          {openOrders.map((o) => {
            const own = o.seller_company_id === company.company.id;
            return (
              <Card key={o.id}>
                <div className="flex flex-wrap items-start justify-between gap-2" data-testid="order">
                  <div>
                    <p className="font-medium">{o.ref} · Sell <span className="whitespace-nowrap">{crypto8(o.amount, o.asset)}</span> · <span className="whitespace-nowrap">{priceFmt(o.rate)}&nbsp;{o.fiat}/{o.asset}</span></p>
                    <p className="text-xs text-muted-foreground">{o.network} · total {money(o.amount * o.rate, o.fiat)} · expires {formatDate(o.expires_at)}{own ? ' · your order' : ''}</p>
                    {o.note ? <p className="mt-1 text-sm">{o.note}</p> : null}
                  </div>
                  {!own && trade ? <Button size="sm" variant="outline" onClick={() => openOffer(o)}>Buy</Button> : <Badge meta={ORDER_STATUS[o.status]} />}
                </div>
                {offering === o.id && new Date(o.expires_at).getTime() > now ? <OfferForm order={o} wallets={accounts.data ?? []} onDone={() => { setOffering(null); board.reload(); }} /> : null}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MarketMine() {
  return <Gate>{(c) => <Mine company={c} />}</Gate>;
}

function Mine({ company }) {
  const trade = canDo(company.role, 'trade');
  const data = useLoad(async () => {
    const orders = must(await supabase.from('mp_orders').select('*, mp_offers(*)').eq('seller_company_id', company.company.id).order('created_at', { ascending: false }).limit(100));
    // V09: mp_my_offers() returns the order ref and asset of the buyer's own offers even when the order is no
    // longer readable (closed, cancelled or expired orders are hidden from buyers by RLS).
    const viaRpc = await supabase.rpc('mp_my_offers');
    const offers = viaRpc.error
      ? must(await supabase.from('mp_offers').select('*, mp_orders(ref, asset, network, fiat)').eq('buyer_company_id', company.company.id).order('created_at', { ascending: false }).limit(100))
      : (viaRpc.data ?? []);
    return { orders, offers };
  });
  const [tradeId, setTradeId] = useState(null);
  const { error, pending, run } = useRpc(() => data.reload());
  if (tradeId) return <Navigate to={`/app/trades/${tradeId}`} />;
  return (
    <div className="space-y-6">
      <PageHeading title="My orders & offers" subtitle="Accepting an offer starts a trade at once and closes the other offers." />
      <MarketNav />
      <FormError message={error} />
      {data.loading && !data.data ? <Loading /> : data.error ? <FormError message={errorText(data.error)} /> : (
        <>
          <Card title="Orders I sell">
            {!data.data.orders.length ? <p className="text-sm text-muted-foreground">No orders yet.</p> : (
              <ul className="space-y-4">
                {data.data.orders.map((o) => (
                  <li key={o.id} className="rounded-xl border border-border p-3" data-testid="my-order">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium">{o.ref} · <span className="whitespace-nowrap">{crypto8(o.amount, o.asset)}</span> · <span className="whitespace-nowrap">{priceFmt(o.rate)}&nbsp;{o.fiat}</span></p>
                      <div className="flex items-center gap-2">
                        <Badge meta={ORDER_STATUS[o.status]} />
                        {o.status === 'published' && trade ? <Button size="sm" variant="outline" disabled={pending} onClick={() => run('mp_cancel_order', { p_order: o.id })}>Cancel</Button> : null}
                      </div>
                    </div>
                    <ul className="mt-2 space-y-2 text-sm">
                      {(o.mp_offers ?? []).map((f) => (
                        <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2" data-testid="received-offer">
                          <span>Offer · {crypto8(f.amount, o.asset)} · valid until {formatDate(f.expires_at)}{f.note ? ` · ${f.note}` : ''}</span>
                          <span className="flex items-center gap-2">
                            <Badge meta={OFFER_STATUS[f.status]} />
                            {f.status === 'pending' && o.status === 'published' && trade ? (
                              <>
                                <Button size="sm" disabled={pending} onClick={async () => { const id = await run('mp_activate_trade', { p_offer: f.id }); if (typeof id === 'string') setTradeId(id); }}>Accept & start trade</Button>
                                <Button size="sm" variant="outline" disabled={pending} onClick={() => run('mp_reject_offer', { p_offer: f.id })}>Reject</Button>
                              </>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Offers I made">
            {!data.data.offers.length ? <p className="text-sm text-muted-foreground">No offers yet.</p> : (
              <ul className="space-y-2 text-sm">
                {data.data.offers.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2">
                    <span data-testid="my-offer">{offerSummary(f, crypto8).join(' · ')} · {formatDate(f.created_at)}</span>
                    <span className="flex items-center gap-2">
                      <Badge meta={OFFER_STATUS[f.status]} />
                      {f.status === 'pending' && trade ? <Button size="sm" variant="outline" disabled={pending} onClick={() => run('mp_withdraw_offer', { p_offer: f.id })}>Withdraw</Button> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

export function ClientTrades() {
  return <Gate>{(c) => <TradesList company={c} />}</Gate>;
}

function TradesList({ company }) {
  const list = useLoad(async () => must(await supabase.from('mp_trades').select('*').order('created_at', { ascending: false }).limit(200)));
  return (
    <div className="space-y-6">
      <PageHeading title="Trades" subtitle="Each trade has a room with instructions, deadline, chat and disputes." />
      <MarketNav />
      {list.loading && !list.data ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : !list.data.length ? (
        <Card><p className="text-sm text-muted-foreground">No trades yet.</p></Card>
      ) : (
        <div className="space-y-3">
          {list.data.map((t) => (
            <Card key={t.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Link className="font-medium hover:text-electric" to={`/app/trades/${t.id}`}>{t.ref} · {t.seller_company_id === company.company.id ? 'You sell' : 'You buy'} {crypto8(t.amount, t.asset)}</Link>
                  <p className="text-xs text-muted-foreground">{money(t.fiat_total, t.fiat)} · {formatDate(t.created_at)}</p>
                </div>
                <Badge meta={TRADE_STATUS[t.status]} />
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function TradeRoom() {
  return <Gate>{(c) => <Room company={c} />}</Gate>;
}

function Room({ company }) {
  const { id } = useParams();
  const room = useLoad(() => loadTradeRoom(id, must), [id]);
  const [ref, setRef] = useState('');
  const [reason, setReason] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const { error, pending, run } = useRpc(() => { setRef(''); setReason(''); setDisputeOpen(false); room.reload(); });
  if (room.loading && !room.data) return <Loading />;
  if (room.error) return <FormError message={errorText(room.error)} />;
  const t = room.data.trade;
  if (!t) return <Notice tone="muted">Trade not found.</Notice>;
  const side = t.seller_company_id === company.company.id ? 'seller' : 'buyer';
  const trade = canDo(company.role, 'trade');
  const si = t.seller_instructions || {};
  const bi = t.buyer_instructions || {};
  const activeCase = room.data.cases.find((c) => c.status !== 'resolved');
  // V01: one description of the current step drives both the header and "What to do now".
  const step = tradeStep({ trade: t, side, caseOpen: Boolean(activeCase), movements: room.data.movements });
  const receiveOn = sellerReceiveAccount(si);
  const canDispute = trade && !activeCase && ['activated', 'escrow_funded', 'payment_reported', 'payment_confirmed'].includes(t.status);
  return (
    <div className="space-y-6">
      <PageHeading title={`Trade ${t.ref}`} subtitle={`${side === 'seller' ? 'You sell.' : 'You buy.'} ${step.text}`} />
      <MarketNav />
      <TradeSummary trade={t} extra={[['Your side', side === 'seller' ? 'Seller' : 'Buyer'], ['Time left to pay', ['escrow_funded', 'activated'].includes(t.status) ? dueIn(t.pay_deadline) : '—']]} />
      <FormError message={error} />
      <Card title="What to do now">
        {['completed', 'cancelled', 'expired'].includes(t.status) ? (
          <p className="text-sm text-muted-foreground" data-testid="instructions-closed">
            {step.text}
          </p>
        ) : t.status === 'disputed' || activeCase ? (
          <p className="text-sm text-muted-foreground" data-testid="instructions-dispute">
            {step.text}
          </p>
        ) : side === 'seller' && t.status !== 'activated' ? (
          <div className="space-y-3 text-sm" data-testid="instructions">
            <p>{step.text} You receive <b>{money(si.receive_fiat, si.receive_currency)}</b> on {receiveOn}.</p>
            {t.status === 'payment_reported' && trade ? (
              <div className="flex flex-wrap items-center gap-2">
                <span>The buyer reports payment reference <b>{t.payment_reference}</b>.</span>
                <Button size="sm" disabled={pending} onClick={() => run('mp_confirm_payment', { p_trade: t.id })}>I received the money on {receiveOn}</Button>
              </div>
            ) : null}
            {t.status === 'payment_confirmed' ? <p className="text-muted-foreground">Our team releases the crypto. No action is needed from you.</p> : null}
          </div>
        ) : side === 'buyer' && !['activated', 'escrow_funded'].includes(t.status) ? (
          <p className="text-sm text-muted-foreground" data-testid="instructions">
            {step.text}
          </p>
        ) : side === 'seller' && step.key === 'seller_deposit_prepared' ? (
          <div className="space-y-3 text-sm" data-testid="instructions">
            <p>{step.text}</p>
            <p>You receive <b>{money(si.receive_fiat, si.receive_currency)}</b> on {receiveOn}.</p>
          </div>
        ) : side === 'seller' ? (
          <div className="space-y-3 text-sm" data-testid="instructions">
            <p>1. Send exactly <b>{crypto8(si.deposit_amount, t.asset)}</b> on <b>{si.deposit_network}</b> to the Cryp2bus settlement wallet:</p>
            <p className="break-all rounded-lg bg-secondary/40 px-3 py-2 font-mono">{si.deposit_address}</p>
            <p>2. You receive <b>{money(si.receive_fiat, si.receive_currency)}</b> on {receiveOn}. Confirm here once it has arrived.</p>
            {t.status === 'payment_reported' && trade ? (
              <div className="flex flex-wrap items-center gap-2">
                <span>The buyer reports payment reference <b>{t.payment_reference}</b>.</span>
                <Button size="sm" disabled={pending} onClick={() => run('mp_confirm_payment', { p_trade: t.id })}>I received the money</Button>
              </div>
            ) : null}
            {t.status === 'activated' && trade ? (
              <div className="flex flex-wrap items-end gap-2">
                <Field id="cancel-reason" label="Cancel before deposit (reason)"><TextInput id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                <Button size="sm" variant="outline" disabled={pending || reason.trim().length < 5} onClick={() => run('mp_cancel_trade', { p_trade: t.id, p_reason: reason })}>Cancel trade</Button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3 text-sm" data-testid="instructions">
            {t.status === 'activated' ? <Notice tone="amber">Wait: the seller deposit is not confirmed yet. Do not pay before it is. The payment deadline below was set when the trade started and includes the time the seller has to deposit.</Notice> : null}
            <p>Pay <b>{money(bi.pay_fiat, bi.pay_currency)}</b> by bank transfer to <b>{bi.pay_to_holder}</b>, IBAN <span className="font-mono">{bi.pay_to_iban}</span>{bi.pay_to_bic ? ` (BIC ${bi.pay_to_bic})` : ''}, before {formatDateTz(t.pay_deadline)}.</p>
            <p>You receive <b>{crypto8(bi.receive_amount, t.asset)}</b> on {bi.receive_network} at <span className="break-all font-mono">{bi.receive_address}</span>.</p>
            {t.status === 'escrow_funded' && trade ? (
              <div className="flex flex-wrap items-end gap-2">
                <Field id="pay-ref" label="Bank transfer reference"><TextInput id="pay-ref" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
                <Button size="sm" disabled={pending || ref.trim().length < 4} onClick={() => run('mp_report_payment', { p_trade: t.id, p_reference: ref })}>I have paid</Button>
              </div>
            ) : null}
          </div>
        )}
        {canDispute ? (
          <div className="mt-4 border-t border-border pt-4">
            {!disputeOpen ? <Button size="sm" variant="outline" onClick={() => setDisputeOpen(true)}>Open a dispute</Button> : (
              <div className="space-y-2">
                <Field id="dispute-reason" label="What went wrong?"><TextArea id="dispute-reason" className="min-h-16" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                <Button size="sm" variant="destructive" disabled={pending || reason.trim().length < 10} onClick={() => run('mp_open_trade_dispute', { p_trade: t.id, p_reason: reason })}>Open dispute</Button>
              </div>
            )}
          </div>
        ) : null}
      </Card>
      <CasePanel cases={room.data.cases} evidence={room.data.evidence} canAdd={trade} onChange={room.reload} />
      <TradeChat trade={t} messages={room.data.messages} mySide={side} canWrite={trade && !['completed', 'cancelled', 'expired'].includes(t.status)} onPosted={room.reload} />
      <TradeTimeline events={room.data.events} />
    </div>
  );
}
