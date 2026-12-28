import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, LifeBuoy, Plus, RotateCcw, Send, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, DetailList, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useLoad } from '@/components/app/AppAuth';
import { REQUEST_KINDS, REQUEST_STATUS, formatDate, pairLabel } from '@/lib/c2b/config';
import { STAFF_ACTION_ROLES, staffCan, useStaffRoles } from '@/lib/c2b/staffRoles';
import { errorText, kickNotify, supabase } from '@/lib/c2b/supabase';
import { cn } from '@/lib/utils';

// Support requests: the client opens a request for the company and talks to the team in a thread;
// staff (ops / compliance / admin) see all requests, reply and change the status.
// Reads go through RLS (own company / staff); every write is a database function.
export const SUPPORT_STATUS = {
  new: { label: 'New', tone: 'blue' },
  in_progress: { label: 'In progress', tone: 'amber' },
  resolved: { label: 'Resolved', tone: 'green' },
};
export const SUPPORT_TOPICS = {
  account: 'Account and access',
  kyb: 'Company verification (KYB)',
  request: 'A deal or payment request',
  payment: 'Payout or incoming payment',
  technical: 'Technical problem',
  other: 'Other question',
};
const STATUS_ORDER = ['new', 'in_progress', 'resolved'];
const TICKET_SELECT = '*, request:c2b_requests(id,ref)';

function useSelected(param) {
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get(param) || '');
  const select = (id) => {
    setSelected(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set(param, id); else url.searchParams.delete(param);
    window.history.replaceState(null, '', url);
  };
  return [selected, select];
}

function Thread({ ticket, admin, canWrite, onPosted }) {
  const msgs = useLoad(async () => must(await supabase.from('c2b_support_messages').select('*').eq('ticket_id', ticket.id).order('created_at')), [ticket.id, ticket.last_message_at]);
  const [body, setBody] = useState('');
  // V78: remember only whether an unsent reply exists, so idle sign-out can say it was not saved.
  useEffect(() => {
    try {
      if (body.trim()) sessionStorage.setItem('c2b_unsaved_support_reply', '1');
      else sessionStorage.removeItem('c2b_unsaved_support_reply');
    } catch { /* ignore */ }
  }, [body]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const send = async (event) => {
    event.preventDefault();
    setError('');
    if (!body.trim()) return;
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_support_reply', { p_ticket: ticket.id, p_body: body.trim() });
    setPending(false);
    if (err) return setError(errorText(err));
    setBody('');
    kickNotify();
    msgs.reload();
    onPosted?.();
  };
  const list = msgs.data ?? [];
  return (
    <div data-testid="support-thread">
      {msgs.loading && !msgs.data ? <Loading /> : msgs.error ? <FormError message={errorText(msgs.error)} /> : (
        <ul className="space-y-3">
          {list.map((m) => {
            const mine = admin ? m.side === 'operator' : m.side === 'client';
            return (
              <li key={m.id} className={cn('max-w-[85%] rounded-xl px-3 py-2 text-sm', mine ? 'ml-auto bg-electric/15' : 'bg-secondary/60')} data-testid="support-message">
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {m.side === 'operator' ? (admin ? m.author_email : 'Cryp2bus team') : m.author_email} · {formatDate(m.created_at)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {canWrite ? (
        <form className="mt-4 space-y-2" onSubmit={send}>
          <FormError message={error} />
          <TextArea id="support-reply" aria-label="Reply" className="min-h-20" maxLength={4000}
            placeholder={admin ? 'Reply to the client…' : 'Add a message for our team…'} value={body} onChange={(e) => setBody(e.target.value)} />
          <Button type="submit" size="sm" disabled={pending || !body.trim()} data-testid="support-send"><Send className="h-4 w-4" />Send</Button>
        </form>
      ) : null}
    </div>
  );
}

function TicketList({ rows, selected, onSelect, admin }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{admin ? 'No support requests match.' : 'No support requests yet.'}</p>;
  return (
    <ul className="divide-y divide-border" data-testid="support-list">
      {rows.map((t) => (
        <li key={t.id}>
          <button type="button" onClick={() => onSelect(t.id)}
            className={cn('flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left hover:text-electric', selected === t.id && 'text-electric')}>
            <span className="min-w-0 flex-1 basis-40">
              <span className="block break-words text-sm font-medium">{t.subject}</span>
              <span className="block break-words text-xs text-muted-foreground">
                {[t.ref, admin ? t.company?.legal_name : null, SUPPORT_TOPICS[t.topic], formatDate(t.last_message_at),
                  admin && t.status !== 'resolved' && t.last_side === 'client' ? 'waiting for our reply' : null,
                  !admin && t.status !== 'resolved' && t.last_side === 'operator' ? 'new reply from our team' : null].filter(Boolean).join(' · ')}
              </span>
            </span>
            <Badge meta={SUPPORT_STATUS[t.status]} />
          </button>
        </li>
      ))}
    </ul>
  );
}


function requestOptionLabel(r) {
  if (!r?.id) return '';
  const kind = REQUEST_KINDS[r.kind]?.label ?? r.kind;
  const status = REQUEST_STATUS[r.status]?.label ?? r.status;
  const when = r.created_at ? formatDate(r.created_at) : '';
  return [r.ref, kind, pairLabel(r), status, when].filter(Boolean).join(' · ');
}

function NewTicket({ requests, onCreated, onCancel }) {
  const [form, setForm] = useState({ topic: 'request', subject: '', body: '', request: '' });
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setPending(true);
    const { data, error: err } = await supabase.rpc('c2b_support_create', {
      p_topic: form.topic, p_subject: form.subject.trim(), p_body: form.body.trim(), p_request: form.request || null,
    });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    onCreated(data);
  };
  return (
    <Card title="New support request">
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} data-testid="support-new-form">
        <div className="sm:col-span-2"><FormError message={error} /></div>
        <Field id="sup-topic" label="Topic">
          <SelectInput id="sup-topic" value={form.topic} onChange={set('topic')}>
            {Object.entries(SUPPORT_TOPICS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </SelectInput>
        </Field>
        <Field id="sup-request" label="Related request (optional)">
          <SelectInput id="sup-request" value={form.request} onChange={set('request')}>
            <option value="">Not about a specific request</option>
            {requests.map((r) => <option key={r.id} value={r.id}>{requestOptionLabel(r)}</option>)}
          </SelectInput>
        </Field>
        {form.request ? (
          <p className="text-xs text-muted-foreground sm:col-span-2" data-testid="related-request-label">{requestOptionLabel(requests.find((r) => r.id === form.request) || {})}</p>
        ) : null}
        <div className="sm:col-span-2">
          <Field id="sup-subject" label="Subject"><TextInput id="sup-subject" maxLength={200} value={form.subject} onChange={set('subject')} placeholder="In a few words" /></Field>
        </div>
        <div className="sm:col-span-2">
          <Field id="sup-body" label="Message"><TextArea id="sup-body" className="min-h-28" maxLength={4000} value={form.body} onChange={set('body')} placeholder="Describe the question. Do not send passwords or one-time codes." /></Field>
        </div>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={pending || form.subject.trim().length < 3 || !form.body.trim()}><Send className="h-4 w-4" />Send to support</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

function TicketHeader({ ticket, admin }) {
  const requestLink = ticket.request
    ? <Link className="text-electric hover:underline" to={admin ? '/app/admin/requests/' + ticket.request.id : '/app/requests/' + ticket.request.id}>{ticket.request.ref}</Link>
    : '—';
  return (
    <DetailList items={[
      ['Reference', ticket.ref],
      ...(admin ? [['Company', ticket.company ? <Link className="text-electric hover:underline" to={'/app/admin/companies/' + ticket.company_id}>{ticket.company.legal_name}</Link> : '—']] : []),
      ['Topic', SUPPORT_TOPICS[ticket.topic] ?? ticket.topic],
      ['Related request', requestLink],
      ['Opened', formatDate(ticket.created_at) + (admin && ticket.created_by_email ? ' · ' + ticket.created_by_email : '')],
      ...(ticket.resolved_at ? [['Resolved', formatDate(ticket.resolved_at)]] : []),
    ]} />
  );
}

// ---------- client cabinet ----------
export function ClientSupport() {
  const d = useLoad(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const member = must(await supabase.from('c2b_members').select('company_id, role').eq('user_id', session.user.id).maybeSingle());
    if (!member) return { member: null, tickets: [], requests: [] };
    const [tickets, requests] = await Promise.all([
      supabase.from('c2b_support_tickets').select(TICKET_SELECT).order('last_message_at', { ascending: false }),
      supabase.from('c2b_requests').select('id, ref, kind, asset, fiat, status, created_at').order('created_at', { ascending: false }).limit(50),
    ]);
    return { member, tickets: must(tickets), requests: must(requests) };
  });
  const [selected, select] = useSelected('ticket');
  const [creating, setCreating] = useState(false);
  const rows = d.data?.tickets ?? [];
  const ticket = rows.find((t) => t.id === selected);

  return (
    <>
      <PageHeading title="Support" subtitle="Questions about your account, verification, deals or payments. Our team replies here and by email."
        action={d.data?.member ? <Button onClick={() => setCreating(true)} data-testid="support-new"><Plus className="h-4 w-4" />New request</Button> : null} />
      {d.loading && !d.data ? <Card><Loading /></Card> : d.error ? <Card><FormError message={errorText(d.error)} /></Card> : !d.data.member ? (
        <Notice tone="amber">Add your company profile first (Company &amp; KYB). Support requests belong to the company account.</Notice>
      ) : (
        <>
          {creating ? <NewTicket requests={d.data.requests} onCancel={() => setCreating(false)} onCreated={(id) => { setCreating(false); select(id); d.reload(); }} /> : null}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card title={'Your requests (' + rows.length + ')'} className="min-w-0">
              <TicketList rows={rows} selected={selected} onSelect={select} />
            </Card>
            {ticket ? (
              <Card title={ticket.subject} action={<Badge meta={SUPPORT_STATUS[ticket.status]} />} className="min-w-0">
                <div className="space-y-4" data-testid="support-detail">
                  <TicketHeader ticket={ticket} />
                  {ticket.status === 'resolved' ? <Notice tone="green">Marked as resolved. Reply below if something is still open and the request reopens.</Notice> : null}
                  <Thread ticket={ticket} canWrite onPosted={d.reload} />
                </div>
              </Card>
            ) : (
              <Card>
                <div className="flex items-start gap-3 text-sm text-muted-foreground">
                  <LifeBuoy className="mt-0.5 h-5 w-5 shrink-0 text-electric" />
                  <p>Select a request to read the conversation, or open a new one. Typical first reply: within one business day.</p>
                </div>
              </Card>
            )}
          </div>
        </>
      )}
    </>
  );
}

// ---------- back office ----------
function StatusTabs({ value, counts, onChange }) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const items = [['open', 'Open (' + ((counts.new ?? 0) + (counts.in_progress ?? 0)) + ')'], ['all', 'All (' + total + ')'],
    ...STATUS_ORDER.map((s) => [s, SUPPORT_STATUS[s].label + ' (' + (counts[s] ?? 0) + ')'])];
  return (
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Support status">
      {items.map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} onClick={() => onChange(key)}
          className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors', value === key ? 'border-electric bg-electric/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}>
          {label}
        </button>
      ))}
    </div>
  );
}

function AdminTicket({ ticket, canAct, onChanged }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const setStatus = async (status) => {
    setError('');
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_admin_support_set_status', { p_ticket: ticket.id, p_status: status });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    onChanged();
  };
  return (
    <Card title={ticket.subject} action={<Badge meta={SUPPORT_STATUS[ticket.status]} />} className="min-w-0">
      <div className="space-y-4" data-testid="support-detail">
        <FormError message={error} />
        <TicketHeader ticket={ticket} admin />
        {canAct ? (
          <div className="flex flex-wrap gap-2" data-testid="support-status-actions">
            {ticket.status === 'new' ? <Button size="sm" variant="outline" disabled={pending} onClick={() => setStatus('in_progress')}><Timer className="h-4 w-4" />Take in progress</Button> : null}
            {ticket.status !== 'resolved' ? <Button size="sm" disabled={pending} onClick={() => setStatus('resolved')} data-testid="support-resolve"><CheckCircle2 className="h-4 w-4" />Mark resolved</Button> : null}
            {ticket.status === 'resolved' ? <Button size="sm" variant="outline" disabled={pending} onClick={() => setStatus('in_progress')}><RotateCcw className="h-4 w-4" />Reopen</Button> : null}
          </div>
        ) : null}
        <Thread ticket={ticket} admin canWrite={canAct} onPosted={onChanged} />
      </div>
    </Card>
  );
}

export function AdminSupport() {
  const roles = useStaffRoles();
  const canAct = staffCan(roles, STAFF_ACTION_ROLES.support);
  const [status, setStatus] = useState('open');
  const [search, setSearch] = useState('');
  const [selected, select] = useSelected('ticket');
  const list = useLoad(async () => must(await supabase.from('c2b_support_tickets')
    .select(TICKET_SELECT + ', company:c2b_companies(legal_name)').order('last_message_at', { ascending: false }).limit(500)));
  const all = list.data ?? [];
  const counts = all.reduce((acc, t) => ({ ...acc, [t.status]: (acc[t.status] ?? 0) + 1 }), {});
  const term = search.trim().toLowerCase();
  const rows = all.filter((t) => (status === 'all' || (status === 'open' ? t.status !== 'resolved' : t.status === status))
    && (!term || [t.ref, t.subject, t.company?.legal_name, t.created_by_email].some((x) => (x ?? '').toLowerCase().includes(term))));
  const ticket = all.find((t) => t.id === selected);

  return (
    <>
      <PageHeading title="Support" subtitle="Client support requests. Reply in the thread and keep the status up to date; the client gets an email on every reply." />
      <div className="flex flex-wrap items-end gap-3">
        <StatusTabs value={status} counts={counts} onChange={setStatus} />
        <TextInput id="support-search" aria-label="Search support requests" placeholder="Search reference, subject, company…" className="ml-auto w-64" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title={'Requests (' + rows.length + ')'}>
          {list.loading && !list.data ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : <TicketList rows={rows} selected={selected} onSelect={select} admin />}
        </Card>
        {ticket ? <AdminTicket key={ticket.id} ticket={ticket} canAct={canAct} onChanged={list.reload} /> : (
          <Card><p className="text-sm text-muted-foreground">Select a request to read the conversation and reply.</p></Card>
        )}
      </div>
    </>
  );
}
