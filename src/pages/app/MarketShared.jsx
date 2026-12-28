import { useRef, useState } from 'react';
import { FileText, Send, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea } from '@/components/demo/Fields';
import { Badge, Card, FormError, Notice } from '@/components/app/AppChrome';
import { openSigned } from '@/pages/app/ClientPages';
import { crypto8, formatDate, formatDateTz, money, priceFmt } from '@/lib/c2b/config';
import { staffCan, useStaffRoles } from '@/lib/c2b/staffRoles';
import { errorText, kickNotify, supabase } from '@/lib/c2b/supabase';
import { CASE_OUTCOMES, CASE_STATUS, MP_BUCKET, MP_MAX_FILE, MP_MIME, TRADE_STATUS, safeFileName } from '@/lib/c2b/marketplace';
import { cn } from '@/lib/utils';

const SIDE_LABEL = { seller: 'Seller', buyer: 'Buyer', operator: 'Cryp2bus team' };

export function TradeSummary({ trade, extra = [] }) {
  return (
    <Card title={`${trade.ref} · ${crypto8(trade.amount, trade.asset)} for ${money(trade.fiat_total, trade.fiat)}`} action={<Badge meta={TRADE_STATUS[trade.status]} />}>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3 text-sm">
        {[
          ['Rate', `${priceFmt(trade.rate)} ${trade.fiat}/${trade.asset}`],
          ['Network', trade.network],
          ['Pay deadline', formatDateTz(trade.pay_deadline)],
          ['Seller fee', `${trade.seller_fee_rate}% · ${crypto8(trade.seller_fee, trade.asset)}`],
          ['Buyer fee', `${trade.buyer_fee_rate}% · ${crypto8(trade.buyer_fee, trade.asset)}`],
          ['Seller deposits', crypto8(trade.escrow_reserve, trade.asset)],
          ['Buyer receives', crypto8(trade.buyer_net_settlement, trade.asset)],
          ...extra,
        ].map(([k, v]) => (
          <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mt-0.5 break-words">{v || '—'}</dd></div>
        ))}
      </dl>
    </Card>
  );
}

export function TradeTimeline({ events }) {
  if (!events?.length) return null;
  return (
    <Card title="Timeline">
      <ol className="space-y-2 text-sm">
        {events.map((e) => (
          <li key={e.id} className="flex flex-wrap gap-x-2">
            <span className="text-muted-foreground">{formatDateTz(e.at)}</span>
            <span>{TRADE_STATUS[e.from_status]?.label ?? e.from_status} → <b>{TRADE_STATUS[e.to_status]?.label ?? e.to_status}</b></span>
            <span className="text-xs text-muted-foreground">({e.actor_kind}{e.note ? ` · ${e.note}` : ''})</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function TradeChat({ trade, messages, mySide, canWrite, onPosted }) {
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const send = async (event) => {
    event.preventDefault();
    if (!body.trim()) return;
    setError('');
    setPending(true);
    const { error: err } = await supabase.rpc('mp_post_trade_message', { p_trade: trade.id, p_body: body.trim() });
    setPending(false);
    if (err) return setError(errorText(err));
    setBody('');
    onPosted();
  };
  return (
    <Card title="Trade chat">
      <p className="mb-3 text-xs text-muted-foreground">Visible to both parties and the Cryp2bus team. Never share passwords or one-time codes.</p>
      {!messages.length ? <p className="text-sm text-muted-foreground">No messages yet.</p> : (
        <ul className="space-y-3" data-testid="trade-chat">
          {messages.map((m) => (
            <li key={m.id} className={cn('max-w-[85%] rounded-xl px-3 py-2 text-sm', m.author_side === mySide ? 'ml-auto bg-electric/15' : 'bg-secondary/60')}>
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">{SIDE_LABEL[m.author_side]} · {formatDate(m.created_at)}</p>
            </li>
          ))}
        </ul>
      )}
      {canWrite ? (
        <form className="mt-4 space-y-2" onSubmit={send}>
          <FormError message={error} />
          <TextArea id="trade-message" aria-label="Message" className="min-h-20" maxLength={4000} placeholder="Write a message…" value={body} onChange={(e) => setBody(e.target.value)} />
          <Button type="submit" size="sm" disabled={pending || !body.trim()}><Send className="h-4 w-4" />Send</Button>
        </form>
      ) : null}
    </Card>
  );
}

function EvidenceForm({ kase, onAdded }) {
  const fileRef = useRef(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    const file = fileRef.current?.files?.[0];
    if (!file && note.trim().length < 3) return setError('Add a note or a file.');
    if (file && (!MP_MIME.includes(file.type) || file.size > MP_MAX_FILE)) return setError('PDF, PNG or JPEG up to 10 MB.');
    setPending(true);
    let path = null;
    if (file) {
      path = `${kase.trade_id}/${crypto.randomUUID()}-${safeFileName(file.name)}`;
      const { error: upErr } = await supabase.storage.from(MP_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (upErr) { setPending(false); return setError(errorText(upErr)); }
    }
    const { error: err } = await supabase.rpc('mp_add_evidence', {
      p_case: kase.id, p_note: note.trim(), p_path: path, p_file_name: file?.name ?? null, p_mime: file?.type ?? null, p_size: file?.size ?? null,
    });
    setPending(false);
    if (err) return setError(errorText(err));
    setNote('');
    if (fileRef.current) fileRef.current.value = '';
    onAdded();
  };
  return (
    <form className="mt-4 space-y-3 rounded-xl border border-border p-3" onSubmit={submit}>
      <FormError message={error} />
      <Field id="evidence-note" label="Evidence note"><TextArea id="evidence-note" className="min-h-16" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What does this show?" /></Field>
      <input ref={fileRef} id="evidence-file" type="file" accept=".pdf,.png,.jpg,.jpeg" className="block text-sm" aria-label="Evidence file" />
      <Button type="submit" size="sm" variant="outline" disabled={pending}><Upload className="h-4 w-4" />Add evidence</Button>
    </form>
  );
}

function StaffDecision({ kase, me, onDone }) {
  const roles = useStaffRoles();
  const canDecide = staffCan(roles, ['compliance', 'admin']);
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const run = async (fn, args) => {
    setError('');
    setPending(true);
    const { error: err } = await supabase.rpc(fn, args);
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    setNote('');
    onDone();
  };
  if (kase.status === 'open') {
    return (
      <div className="mt-4 space-y-3 rounded-xl border border-border p-3">
        <p className="text-sm font-medium">Propose a decision (a second compliance / admin person approves)</p>
        <FormError message={error} />
        <Field id="case-outcome" label="Outcome">
          <SelectInput id="case-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="">Choose…</option>
            {Object.entries(CASE_OUTCOMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </SelectInput>
        </Field>
        <Field id="case-note" label="Reasoning (shared with both parties)"><TextArea id="case-note" className="min-h-16" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {canDecide ? <Button size="sm" disabled={pending || !outcome} onClick={() => run('mp_admin_propose_case_resolution', { p_case: kase.id, p_outcome: outcome, p_note: note })}>Propose decision</Button>
          : <p className="text-xs text-muted-foreground">Dispute decisions need the compliance or admin role.</p>}
      </div>
    );
  }
  if (kase.status === 'resolution_proposed') {
    const mine = kase.proposed_by === me;
    return (
      <div className="mt-4 space-y-3 rounded-xl border border-border p-3">
        <p className="text-sm">Proposed: <b>{CASE_OUTCOMES[kase.proposed_outcome]}</b> — {kase.proposed_note}</p>
        <FormError message={error} />
        {mine ? <Notice tone="amber">You proposed this. Another compliance or admin person must decide.</Notice>
          : !canDecide ? <p className="text-xs text-muted-foreground">Dispute decisions need the compliance or admin role.</p> : (
          <>
            <Field id="case-return" label="Reason if sending back"><TextArea id="case-return" className="min-h-16" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending} onClick={() => run('mp_admin_decide_case_resolution', { p_case: kase.id, p_approve: true, p_reason: null })}>Approve decision</Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => run('mp_admin_decide_case_resolution', { p_case: kase.id, p_approve: false, p_reason: note })}>Send back</Button>
            </div>
          </>
        )}
      </div>
    );
  }
  return null;
}

export function CasePanel({ cases, evidence, staff, me, canAdd, onChange }) {
  const [error, setError] = useState('');
  if (!cases?.length) return null;
  return (
    <Card title="Dispute">
      <FormError message={error} />
      <div className="space-y-5">
        {cases.map((c) => (
          <div key={c.id} data-testid="case">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">{c.ref}</p>
              <Badge meta={CASE_STATUS[c.status]} />
            </div>
            <p className="mt-1 text-sm">Reason: {c.reason}</p>
            {c.status === 'resolved' ? (
              <Notice tone="green">Decision: {CASE_OUTCOMES[c.outcome]}. {c.resolution_note}
                {c.outcome !== 'cancel_unfunded' ? ' Staff now record the movement (two people).' : ''}</Notice>
            ) : null}
            <ul className="mt-3 space-y-2 text-sm">
              {evidence.filter((e) => e.case_id === c.id).map((e) => (
                <li key={e.id} className="rounded-lg bg-secondary/40 px-3 py-2">
                  <span className="text-xs text-muted-foreground">{SIDE_LABEL[e.author_side]} · {formatDate(e.created_at)}</span>
                  {e.note ? <p className="whitespace-pre-wrap">{e.note}</p> : null}
                  {e.storage_path ? (
                    <button type="button" className="mt-1 inline-flex items-center gap-1 text-electric hover:underline"
                      onClick={() => openSigned(e.storage_path, MP_BUCKET).catch((err) => setError(errorText(err)))}>
                      <FileText className="h-4 w-4" />{e.file_name}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {c.status !== 'resolved' && canAdd ? <EvidenceForm kase={c} onAdded={onChange} /> : null}
            {staff ? <StaffDecision kase={c} me={me} onDone={onChange} /> : null}
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Loads everything for one trade room (RLS decides what the caller sees). */
export async function loadTradeRoom(id, must) {
  const [trade, events, messages, cases, evidence, movements] = await Promise.all([
    supabase.from('mp_trades').select('*').eq('id', id).maybeSingle(),
    supabase.from('mp_trade_events').select('*').eq('trade_id', id).order('at'),
    supabase.from('mp_messages').select('*').eq('trade_id', id).order('created_at'),
    supabase.from('mp_cases').select('*').eq('trade_id', id).order('created_at'),
    supabase.from('mp_case_evidence').select('*').eq('trade_id', id).order('created_at'),
    supabase.from('mp_movements').select('*').eq('trade_id', id).order('prepared_at'),
  ]);
  return {
    trade: must(trade), events: must(events), messages: must(messages), cases: must(cases), evidence: must(evidence), movements: must(movements),
  };
}
