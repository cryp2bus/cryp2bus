import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useAppAuth, useLoad } from '@/components/app/AppAuth';
import { CasePanel, TradeChat, TradeSummary, TradeTimeline, loadTradeRoom } from '@/pages/app/MarketShared';
import { crypto8, formatDate, money } from '@/lib/c2b/config';
import { errorText, kickNotify, supabase } from '@/lib/c2b/supabase';
import { MOVEMENT_PURPOSE, MOVEMENT_STATUS, TRADE_STATUS } from '@/lib/c2b/marketplace';
import { ScreeningPanel } from '@/components/app/CompliancePanels';
import { staffCan, useStaffRoles } from '@/lib/c2b/staffRoles';

export { useStaffRoles };

const TRADE_SELECT = '*, seller:c2b_companies!mp_trades_seller_company_id_fkey(legal_name), buyer:c2b_companies!mp_trades_buyer_company_id_fkey(legal_name)';


function RolesLine({ roles }) {
  return <p className="text-xs text-muted-foreground">Your roles: {roles?.length ? roles.join(', ') : 'none'} · ops records (maker), compliance confirms (checker), admin can do both but never on the same item.</p>;
}

function useRpc(onDone) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const run = async (fn, args) => {
    setError('');
    setPending(true);
    const { error: err } = await supabase.rpc(fn, args);
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    onDone?.();
  };
  return { error, pending, run };
}

function MovementRow({ m, me, onDone }) {
  const roles = useStaffRoles();
  const canCheck = staffCan(roles, ['compliance', 'admin']);
  const [reason, setReason] = useState('');
  const { error, pending, run } = useRpc(onDone);
  const scr = useLoad(async () => must(await supabase.from('c2b_screenings').select('*').eq('subject_type', 'movement').eq('subject_id', m.id).order('created_at', { ascending: false })), [m.id, m.kyt_status]);
  return (
    <li className="rounded-xl border border-border p-3 text-sm" data-testid="movement">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span><b>{MOVEMENT_PURPOSE[m.purpose]}</b> · {crypto8(m.amount, m.asset)} · tx <span className="font-mono">{m.tx_reference}</span></span>
        <Badge meta={MOVEMENT_STATUS[m.status]} />
      </div>
      <p className="mt-1 break-all text-xs text-muted-foreground">Address {m.address} · recorded {formatDate(m.prepared_at)}{m.void_reason ? ` · voided: ${m.void_reason}` : ''}</p>
      <ScreeningPanel subjectType="movement" subjectId={m.id} rows={scr.data ?? []} onDone={() => { scr.reload(); onDone?.(); }} title="KYT screening (address + transaction)" />
      {m.status === 'prepared' ? (
        <div className="mt-2 space-y-2">
          <FormError message={error} />
          {m.prepared_by === me ? <Notice tone="amber">You recorded this movement. Another staff member (compliance or admin) must confirm it.</Notice>
            : !canCheck ? <p className="text-xs text-muted-foreground">Confirmation (checker) needs the compliance or admin role.</p> : (
            <Button size="sm" disabled={pending} onClick={() => run('mp_admin_confirm_movement', { p_movement: m.id, p_approve: true, p_reason: null })}>Confirm (checker)</Button>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Field id={`void-${m.id}`} label="Void reason"><TextInput id={`void-${m.id}`} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button size="sm" variant="outline" disabled={pending || reason.trim().length < 5} onClick={() => run('mp_admin_confirm_movement', { p_movement: m.id, p_approve: false, p_reason: reason })}>Void</Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function PrepareMovement({ trade, cases, onDone }) {
  const roles = useStaffRoles();
  const resolved = cases.find((c) => c.status === 'resolved');
  const suggested = trade.status === 'activated' ? 'escrow_in'
    : trade.status === 'payment_confirmed' ? 'release'
      : trade.status === 'disputed' && resolved?.outcome === 'release_to_buyer' ? 'release'
        : trade.status === 'disputed' && resolved?.outcome === 'refund_to_seller' ? 'refund' : null;
  const [purpose, setPurpose] = useState(suggested || 'escrow_in');
  const [tx, setTx] = useState('');
  const [note, setNote] = useState('');
  const { error, pending, run } = useRpc(() => { setTx(''); setNote(''); onDone(); });
  if (!suggested && trade.status !== 'escrow_funded') return null;
  if (!staffCan(roles, ['ops', 'admin'])) {
    return <p className="mt-4 text-xs text-muted-foreground">Recording a movement (maker) needs the ops or admin role.</p>;
  }
  return (
    <div className="mt-4 space-y-3 rounded-xl border border-border p-3">
      <p className="text-sm font-medium">Record a movement (maker: ops or admin)</p>
      <FormError message={error} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="mv-purpose" label="Movement">
          <SelectInput id="mv-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            {Object.entries(MOVEMENT_PURPOSE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </SelectInput>
        </Field>
        <Field id="mv-tx" label="On-chain transaction reference"><TextInput id="mv-tx" value={tx} onChange={(e) => setTx(e.target.value)} /></Field>
        <Field id="mv-note" label="Note"><TextInput id="mv-note" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <Button size="sm" disabled={pending || tx.trim().length < 4} onClick={() => run('mp_admin_prepare_movement', { p_trade: trade.id, p_purpose: purpose, p_tx_reference: tx, p_note: note })}>Record movement</Button>
    </div>
  );
}

function FlagsCard() {
  const auth = useAppAuth();
  const roles = useStaffRoles();
  const isAdminRole = staffCan(roles, ['admin']);
  const data = useLoad(async () => ({
    flags: must(await supabase.from('c2b_feature_flags').select('*').order('key')),
    changes: must(await supabase.from('c2b_feature_flag_changes').select('*').order('proposed_at', { ascending: false }).limit(20)),
  }));
  const [reason, setReason] = useState('');
  const { error, pending, run } = useRpc(() => { setReason(''); data.reload(); });
  if (!data.data || !isAdminRole) return null;
  return (
    <Card title="Feature flags (two admins)">
      <FormError message={error} />
      <ul className="space-y-3 text-sm">
        {data.data.flags.map((f) => (
          <li key={f.key} className="flex flex-wrap items-center justify-between gap-2">
            <span><b>{f.key}</b> · {f.enabled ? 'on' : 'off'} · {f.description}</span>
            <span className="flex items-end gap-2">
              <TextInput id={`flag-${f.key}`} aria-label="Reason" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button size="sm" variant="outline" disabled={pending || reason.trim().length < 5} onClick={() => run('c2b_admin_propose_flag', { p_key: f.key, p_enabled: !f.enabled, p_reason: reason })}>Propose {f.enabled ? 'off' : 'on'}</Button>
            </span>
          </li>
        ))}
      </ul>
      {data.data.changes.filter((c) => c.status === 'pending').map((c) => (
        <div key={c.id} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2 text-sm">
          <span>{c.key} → {c.enabled ? 'on' : 'off'} · {c.reason}</span>
          {c.proposed_by === auth.user.id ? <span className="text-xs text-muted-foreground">Waiting for a second admin</span> : (
            <span className="flex gap-2">
              <Button size="sm" disabled={pending} onClick={() => run('c2b_admin_decide_flag', { p_change: c.id, p_approve: true })}>Apply</Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => run('c2b_admin_decide_flag', { p_change: c.id, p_approve: false })}>Reject</Button>
            </span>
          )}
        </div>
      ))}
    </Card>
  );
}

const QUEUES = {
  todo: { label: 'Needs staff', statuses: ['activated', 'payment_confirmed', 'release_prepared', 'disputed', 'payment_reported'] },
  disputed: { label: 'Disputes', statuses: ['disputed'] },
  open: { label: 'All open', statuses: ['activated', 'escrow_funded', 'payment_reported', 'payment_confirmed', 'release_prepared', 'disputed'] },
  closed: { label: 'Closed', statuses: ['completed', 'cancelled', 'expired'] },
};

export function AdminMarket() {
  const auth = useAppAuth();
  const roles = useStaffRoles();
  const [queue, setQueue] = useState('todo');
  const data = useLoad(async () => ({
    movements: must(await supabase.from('mp_movements').select('*, mp_trades(ref, id)').eq('status', 'prepared').order('prepared_at')),
    trades: must(await supabase.from('mp_trades').select(TRADE_SELECT).in('status', QUEUES[queue].statuses).order('updated_at', { ascending: true }).limit(200)),
    wallets: must(await supabase.from('c2b_settlement_wallets').select('*').eq('active', true).order('asset')),
  }), [queue]);
  return (
    <div className="space-y-6">
      <PageHeading title="Marketplace queue" subtitle="Record deposits and releases as a maker; confirm as a different person. Disputes need two people."
        action={<SelectInput id="mp-queue" className="w-48" value={queue} onChange={(e) => setQueue(e.target.value)}>{Object.entries(QUEUES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</SelectInput>} />
      <RolesLine roles={roles.data} />
      {data.loading && !data.data ? <Loading /> : data.error ? <FormError message={errorText(data.error)} /> : (
        <>
          <Card title={`Movements waiting for a checker (${data.data.movements.length})`}>
            {!data.data.movements.length ? <p className="text-sm text-muted-foreground">Nothing to confirm.</p> : (
              <ul className="space-y-3">
                {data.data.movements.map((m) => (
                  <div key={m.id}>
                    <Link className="text-xs text-electric hover:underline" to={`/app/admin/market/trades/${m.trade_id}`}>{m.mp_trades?.ref}</Link>
                    <MovementRow m={m} me={auth.user.id} onDone={data.reload} />
                  </div>
                ))}
              </ul>
            )}
          </Card>
          <Card title={`Trades · ${QUEUES[queue].label} (${data.data.trades.length})`}>
            {!data.data.trades.length ? <p className="text-sm text-muted-foreground">Nothing here.</p> : (
              <ul className="space-y-2 text-sm">
                {data.data.trades.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2" data-testid="queue-trade">
                    <span><Link className="font-medium hover:text-electric" to={`/app/admin/market/trades/${t.id}`}>{t.ref}</Link> · {crypto8(t.amount, t.asset)} · {money(t.fiat_total, t.fiat)} · {t.seller?.legal_name} → {t.buyer?.legal_name}</span>
                    <Badge meta={TRADE_STATUS[t.status]} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Settlement wallets">
            <ul className="space-y-1 text-sm">{data.data.wallets.map((w) => <li key={w.id}>{w.asset} · {w.network} · <span className="break-all font-mono">{w.address}</span> {w.label ? `· ${w.label}` : ''}</li>)}</ul>
          </Card>
          <FlagsCard />
        </>
      )}
    </div>
  );
}

export function AdminTrade() {
  const { id } = useParams();
  const auth = useAppAuth();
  const roles = useStaffRoles();
  const room = useLoad(async () => {
    const r = await loadTradeRoom(id, must);
    r.parties = must(await supabase.from('mp_trades').select(TRADE_SELECT).eq('id', id).maybeSingle());
    return r;
  }, [id]);
  const [reason, setReason] = useState('');
  const { error, pending, run } = useRpc(() => { setReason(''); room.reload(); });
  if (room.loading && !room.data) return <Loading />;
  if (room.error) return <FormError message={errorText(room.error)} />;
  const t = room.data.trade;
  if (!t) return <Notice tone="muted">Trade not found.</Notice>;
  return (
    <div className="space-y-6">
      <PageHeading title={`Trade ${t.ref}`} subtitle={`${room.data.parties?.seller?.legal_name} sells to ${room.data.parties?.buyer?.legal_name}`}
        action={<Link className="text-sm text-electric hover:underline" to="/app/admin/market">Back to the queue</Link>} />
      <RolesLine roles={roles.data} />
      <TradeSummary trade={t} extra={[['Payment reference', t.payment_reference], ['Seller deposit address', t.seller_instructions?.deposit_address], ['Buyer wallet', t.buyer_instructions?.receive_address]]} />
      <Card title="Movements (maker-checker)">
        {!room.data.movements.length ? <p className="text-sm text-muted-foreground">No movements yet.</p> : (
          <ul className="space-y-3">{room.data.movements.map((m) => <MovementRow key={m.id} m={m} me={auth.user.id} onDone={room.reload} />)}</ul>
        )}
        <PrepareMovement trade={t} cases={room.data.cases} onDone={room.reload} />
        {t.status === 'activated' ? (
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <FormError message={error} />
            <Field id="staff-cancel" label="Cancel before funding (reason)"><TextArea id="staff-cancel" className="min-h-10" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button size="sm" variant="outline" disabled={pending || reason.trim().length < 5} onClick={() => run('mp_cancel_trade', { p_trade: t.id, p_reason: reason })}>Cancel trade</Button>
          </div>
        ) : null}
      </Card>
      <CasePanel cases={room.data.cases} evidence={room.data.evidence} staff me={auth.user.id} canAdd onChange={room.reload} />
      <TradeChat trade={t} messages={room.data.messages} mySide="operator" canWrite onPosted={room.reload} />
      <TradeTimeline events={room.data.events} />
    </div>
  );
}
