import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Plus, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, DetailList, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useLoad } from '@/components/app/AppAuth';
import { PAGE_SIZE, Pager } from '@/components/app/ListTools';
import { downloadCsv, formatDate } from '@/lib/c2b/config';
import { errorText, kickNotify, supabase } from '@/lib/c2b/supabase';

// Back office → Leads: website applications (cryp2bus.leads) with a sales pipeline.
// All reads and writes go through staff RPCs (ops / compliance / admin, second factor).
export const LEAD_STATUS = {
  new: { label: 'New', tone: 'blue' },
  contacted: { label: 'Contacted', tone: 'amber' },
  invited: { label: 'Invited', tone: 'amber' },
  kyb: { label: 'KYB', tone: 'blue' },
  active: { label: 'Active', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
};
const STATUS_ORDER = ['new', 'contacted', 'invited', 'kyb', 'active', 'rejected'];

const CSV_COLUMNS = [
  ['created_at', 'Created (UTC)'], ['status', 'Status'], ['company', 'Company'], ['country', 'Country'], ['name', 'Contact name'],
  ['email', 'Email'], ['phone', 'Phone'], ['contact_channel', 'Preferred channel'], ['contact_handle', 'Handle'],
  ['interest', 'Interest'], ['monthly_volume', 'Monthly volume'], ['asset', 'Asset'], ['side', 'Side'],
  ['assigned_email', 'Assignee'], ['invited_at', 'Invited at (UTC)'], ['invite_count', 'Invitations sent'],
  ['linked_company', 'Cabinet company'], ['linked_company_status', 'Cabinet company status'],
  ['source', 'Source'], ['form', 'Form'], ['utm_source', 'UTM source'], ['utm_medium', 'UTM medium'], ['utm_campaign', 'UTM campaign'],
];

function useRpc(onDone) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const run = async (fn, args) => {
    setError('');
    setPending(true);
    const { data, error: err } = await supabase.rpc(fn, args);
    setPending(false);
    if (err) { setError(errorText(err)); return null; }
    onDone?.(data);
    return data;
  };
  return { error, pending, run };
}

function StatusTabs({ value, counts, onChange }) {
  const total = Object.values(counts ?? {}).reduce((a, b) => a + Number(b), 0);
  const items = [['all', `All (${total})`], ...STATUS_ORDER.map((s) => [s, `${LEAD_STATUS[s].label} (${counts?.[s] ?? 0})`])];
  return (
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Lead status">
      {items.map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} onClick={() => onChange(key)}
          className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${value === key ? 'border-electric bg-electric/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

function LeadDetail({ id, staff, onChanged }) {
  const d = useLoad(async () => must(await supabase.rpc('c2b_admin_lead_detail', { p_lead: id })), [id]);
  const [note, setNote] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [next, setNext] = useState('');
  const [notice, setNotice] = useState('');
  const [inviteError, setInviteError] = useState('');
  const { error, pending, run } = useRpc((data) => { d.reload(); onChanged?.(); return data; });
  if (d.loading && !d.data) return <Card><Loading /></Card>;
  if (d.error) return <Card><FormError message={errorText(d.error)} /></Card>;
  const { lead, notes, history, audit, allowed } = d.data;
  const canInvite = ['new', 'contacted', 'invited'].includes(lead.status);

  const invite = async () => {
    const again = lead.status === 'invited';
    if (!window.confirm(`${again ? 'Send the invitation again' : 'Invite'} ${lead.email} to the business cabinet?`)) return;
    setNotice('');
    // Preferred: edge function adds a personal Supabase Auth link (invite / magic link).
    // Fallback (function not deployed): the database RPC queues the invitation with the cabinet sign-up link.
    const { data, error: fnErr, response } = await supabase.functions.invoke('c2b-leads', { body: { action: 'invite', lead_id: id } });
    let res = null;
    let linkType = data?.link_type;
    if (!fnErr && data?.detail) {
      res = data.detail;
    } else if (!response || response.status === 404) {
      res = await run('c2b_admin_lead_invite', { p_lead: id });
      linkType = 'signup_page';
    } else {
      let message = '';
      try { message = (await response.clone().json())?.error ?? ''; } catch { /* ignore */ }
      setInviteError(message || errorText(fnErr));
      return;
    }
    if (res) {
      kickNotify();
      d.reload();
      onChanged?.();
      setNotice(linkType === 'signup_page'
        ? 'Invitation queued with the cabinet sign-up link. On the TEST environment emails are only logged (see Emails).'
        : 'Invitation with a personal sign-in link queued. On the TEST environment emails are only logged (see Emails).');
    }
  };
  const changeStatus = async () => {
    if (!next) return;
    const res = await run('c2b_admin_lead_set_status', { p_lead: id, p_status: next, p_note: statusNote.trim() || null });
    if (res) { setNext(''); setStatusNote(''); }
  };
  const addNote = async () => {
    if (!note.trim()) return;
    const res = await run('c2b_admin_lead_add_note', { p_lead: id, p_body: note.trim() });
    if (res) setNote('');
  };

  return (
    <div className="space-y-4" data-testid="lead-detail">
      <Card title={lead.company || lead.name || lead.email} action={<Badge meta={LEAD_STATUS[lead.status]} />}>
        <FormError message={error || inviteError} />
        {notice ? <Notice tone="blue">{notice}</Notice> : null}
        <DetailList items={[
          ['Contact', lead.name || '—'],
          ['Email', lead.email ? <a className="text-electric hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a> : '—'],
          ['Phone', lead.phone || '—'],
          ['Preferred channel', [lead.contact_channel, lead.contact_handle].filter(Boolean).join(' · ') || '—'],
          ['Country', lead.country || '—'],
          ['Interest', [lead.interest, lead.side, lead.asset].filter(Boolean).join(' · ') || '—'],
          ['Monthly volume', lead.monthly_volume || '—'],
          ['Received', formatDate(lead.created_at)],
          ['Source', [lead.source, lead.form, lead.utm_source && `utm: ${lead.utm_source}/${lead.utm_medium ?? ''}/${lead.utm_campaign ?? ''}`].filter(Boolean).join(' · ') || '—'],
          ['Invitations', lead.invite_count ? `${lead.invite_count} · last ${formatDate(lead.invited_at)}` : 'none'],
          ['Cabinet company', lead.company_id
            ? <Link className="text-electric hover:underline" to={`/app/admin/companies/${lead.company_id}`}>{lead.linked_company} ({lead.linked_company_status})</Link>
            : 'not registered yet'],
        ]} />
        {lead.message ? <p className="mt-3 whitespace-pre-wrap rounded-lg bg-secondary/40 px-3 py-2 text-sm">{lead.message}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          {canInvite ? (
            <Button size="sm" disabled={pending} onClick={invite} data-testid="lead-invite">
              <Send className="h-4 w-4" />{lead.status === 'invited' ? 'Send invitation again' : 'Invite to cabinet'}
            </Button>
          ) : null}
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Status">
          {allowed.length ? (
            <div className="space-y-3">
              <Field id="lead-next" label="Move to">
                <SelectInput id="lead-next" value={next} onChange={(e) => setNext(e.target.value)}>
                  <option value="">Select…</option>
                  {allowed.map((s) => <option key={s} value={s}>{LEAD_STATUS[s]?.label ?? s}</option>)}
                </SelectInput>
              </Field>
              <Field id="lead-status-note" label={next === 'rejected' ? 'Reason (required)' : 'Note (optional)'}>
                <TextInput id="lead-status-note" value={statusNote} onChange={(e) => setStatusNote(e.target.value)} />
              </Field>
              <Button size="sm" disabled={pending || !next || (next === 'rejected' && statusNote.trim().length < 3)} onClick={changeStatus}>Update status</Button>
            </div>
          ) : <p className="text-sm text-muted-foreground">No further status changes.</p>}
        </Card>
        <Card title="Assignee">
          <Field id="lead-assignee" label="Responsible staff member">
            <SelectInput id="lead-assignee" value={lead.assigned_to ?? ''} disabled={pending}
              onChange={(e) => run('c2b_admin_lead_assign', { p_lead: id, p_user: e.target.value || null })}>
              <option value="">Unassigned</option>
              {staff.map((s) => <option key={s.user_id} value={s.user_id}>{s.email}{s.roles?.length ? ` (${s.roles.join(', ')})` : ''}</option>)}
            </SelectInput>
          </Field>
        </Card>
      </div>

      <Card title={`Staff notes (${notes.length})`}>
        <div className="space-y-2">
          <TextArea id="lead-note" className="min-h-16" placeholder="Add an internal note…" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button size="sm" variant="outline" disabled={pending || !note.trim()} onClick={addNote}>Add note</Button>
        </div>
        {notes.length ? (
          <ul className="mt-3 divide-y divide-border text-sm" data-testid="lead-notes">
            {notes.map((n) => (
              <li key={n.id} className="py-2">
                <p className="whitespace-pre-wrap">{n.body}</p>
                <p className="text-xs text-muted-foreground">{n.author_email || 'staff'} · {formatDate(n.created_at)}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      <Card title="Status history">
        {!history.length ? <p className="text-sm text-muted-foreground">No status changes yet (received as new).</p> : (
          <ul className="divide-y divide-border text-sm" data-testid="lead-history">
            {history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{LEAD_STATUS[h.from]?.label ?? h.from} → <b>{LEAD_STATUS[h.to]?.label ?? h.to}</b>{h.note ? <span className="text-muted-foreground"> · {h.note}</span> : null}</span>
                <span className="text-xs text-muted-foreground">{h.actor_email || h.actor_kind} · {formatDate(h.at)}</span>
              </li>
            ))}
          </ul>
        )}
        {audit.filter((a) => a.action !== 'lead.status_changed').length ? (
          <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
            {audit.filter((a) => a.action !== 'lead.status_changed').map((a) => (
              <li key={a.id}>{a.action.replace('lead.', '').replace('_', ' ')}{a.details?.to_email ? ` → ${a.details.to_email}` : ''} · {a.actor_email || 'system'} · {formatDate(a.at)}</li>
            ))}
          </ul>
        ) : null}
      </Card>
    </div>
  );
}


function AddLead({ onCreated, onClose }) {
  const [form, setForm] = useState({ company: '', email: '', name: '', country: '', phone: '' });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const { error, pending, run } = useRpc();
  const submit = async (e) => {
    e.preventDefault();
    const id = await run('c2b_admin_lead_create', {
      p_company: form.company.trim(), p_email: form.email.trim(), p_name: form.name.trim(), p_country: form.country.trim(), p_phone: form.phone.trim(),
    });
    if (id) onCreated(id);
  };
  return (
    <Card title="Add a lead" action={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      <form className="grid gap-3 sm:grid-cols-2" noValidate onSubmit={submit}>
        <div className="sm:col-span-2"><FormError message={error} /></div>
        <Field id="nl-company" label="Company"><TextInput id="nl-company" value={form.company} onChange={set('company')} /></Field>
        <Field id="nl-email" label="Email"><TextInput id="nl-email" type="email" value={form.email} onChange={set('email')} /></Field>
        <Field id="nl-name" label="Contact name"><TextInput id="nl-name" value={form.name} onChange={set('name')} /></Field>
        <Field id="nl-country" label="Country"><TextInput id="nl-country" value={form.country} onChange={set('country')} /></Field>
        <Field id="nl-phone" label="Phone"><TextInput id="nl-phone" value={form.phone} onChange={set('phone')} /></Field>
        <div className="flex items-end"><Button type="submit" size="sm" disabled={pending}>Save lead</Button></div>
      </form>
    </Card>
  );
}


const FUNNEL_STAGES = [['new', 'Received'], ['contacted', 'Contacted'], ['invited', 'Invited'], ['kyb', 'Started KYB'], ['active', 'Active client']];
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');

/** Funnel for leads received in the period: how many reached each stage (now or earlier) and conversion. */
function LeadsFunnel({ refreshKey }) {
  const [days, setDays] = useState(30);
  const f = useLoad(async () => must(await supabase.rpc('c2b_admin_leads_funnel', { p_days: days })), [days, refreshKey]);
  const v = f.data;
  return (
    <Card title="Funnel" action={(
      <SelectInput id="funnel-days" aria-label="Funnel period" className="w-36" value={days} onChange={(e) => setDays(Number(e.target.value))}>
        <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last 12 months</option>
      </SelectInput>
    )}>
      {f.error ? <FormError message={errorText(f.error)} /> : !v ? <Loading /> : (
        <div data-testid="leads-funnel">
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {FUNNEL_STAGES.map(([k, label], i) => {
              const n = v.reached?.[k] ?? 0;
              const prev = i ? (v.reached?.[FUNNEL_STAGES[i - 1][0]] ?? 0) : null;
              return (
                <li key={k} className="rounded-xl border border-border px-3 py-2" data-testid={`funnel-${k}`}>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="text-xl font-semibold">{n}</p>
                  <p className="text-xs text-muted-foreground">{i ? `${pct(n, prev)} of previous · ${pct(n, v.total)} of all` : `in ${v.days} days`}</p>
                </li>
              );
            })}
          </ol>
          <p className="mt-3 text-xs text-muted-foreground">
            Rejected: {v.current?.rejected ?? 0}
            {' · '}Median time to first contact: {v.median_hours_to_contact == null ? '—' : `${v.median_hours_to_contact} h`}
            {' · '}Open and unassigned: {v.unassigned_open}
            {' · '}New for more than 2 days: <span className={v.stale_new ? 'text-amber-500' : ''}>{v.stale_new}</span>
            {Object.keys(v.sources ?? {}).length ? ` · Sources: ${Object.entries(v.sources).map(([k, n]) => `${k} ${n}`).join(', ')}` : ''}
          </p>
        </div>
      )}
    </Card>
  );
}

export default function AdminLeads() {
  const initial = new URLSearchParams(window.location.search);
  const [status, setStatus] = useState(initial.get('status') || 'all');
  const [assignee, setAssignee] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(initial.get('lead') || '');
  const [adding, setAdding] = useState(false);
  const list = useLoad(async () => must(await supabase.rpc('c2b_admin_leads_list', {
    p_status: status, p_assignee: assignee, p_search: search.trim() || null, p_limit: 1000,
  })), [status, assignee, search]);
  const staff = useLoad(async () => must(await supabase.rpc('c2b_admin_lead_staff')) ?? []);
  const rows = list.data?.rows ?? [];
  const [page, setPage] = useState(1);
  const [filterKey, setFilterKey] = useState('');
  const currentKey = status + '|' + assignee + '|' + search;
  if (filterKey !== currentKey) {
    setFilterKey(currentKey);
    setPage(1);
  }
  const pager = { page, setPage, from: (page - 1) * PAGE_SIZE };
  const pageRows = rows.slice(pager.from, pager.from + PAGE_SIZE);

  const select = (id) => {
    setSelected(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('lead', id); else url.searchParams.delete('lead');
    window.history.replaceState(null, '', url);
  };
  const exportCsv = () => downloadCsv(`cryp2bus-leads-${new Date().toISOString().slice(0, 10)}.csv`,
    CSV_COLUMNS.map(([, h]) => h), rows.map((r) => CSV_COLUMNS.map(([k]) => r[k])));

  return (
    <>
      <PageHeading title="Leads" subtitle="Applications from the website form. Move them through the pipeline, assign a responsible person, invite to the cabinet."
        action={(
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setAdding(true)} data-testid="leads-add"><Plus className="h-4 w-4" />Add lead</Button>
            <Button variant="outline" disabled={!rows.length} onClick={exportCsv} data-testid="leads-export"><Download className="h-4 w-4" />Export CSV</Button>
          </div>
        )} />
      <LeadsFunnel refreshKey={list.data} />
      {adding ? <AddLead onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); list.reload(); select(id); }} /> : null}
      <div className="flex flex-wrap items-end gap-3">
        <StatusTabs value={status} counts={list.data?.counts} onChange={setStatus} />
        <div className="ml-auto flex flex-wrap gap-2">
          <TextInput id="lead-search" aria-label="Search leads" placeholder="Search company, name, email…" className="w-60" value={search} onChange={(e) => setSearch(e.target.value)} />
          <SelectInput id="lead-assignee-filter" aria-label="Assignee filter" className="w-52" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="all">All assignees</option>
            <option value="me">Assigned to me</option>
            <option value="none">Unassigned</option>
            {(staff.data ?? []).map((s) => <option key={s.user_id} value={s.user_id}>{s.email}</option>)}
          </SelectInput>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title={`Leads (${rows.length})`}>
          {list.loading && !list.data ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : !rows.length ? (
            <p className="text-sm text-muted-foreground">No leads match.</p>
          ) : (
            <ul className="divide-y divide-border" data-testid="leads-list">
              {pageRows.map((l) => (
                <li key={l.id}>
                  <button type="button" onClick={() => select(l.id)}
                    className={`flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left hover:text-electric ${selected === l.id ? 'text-electric' : ''}`}>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{l.company || l.name || l.email}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[l.country, l.email, formatDate(l.created_at), l.assigned_email ? `→ ${l.assigned_email}` : null, l.notes_count ? `${l.notes_count} note(s)` : null].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <Badge meta={LEAD_STATUS[l.status]} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Pager q={pager} total={list.data ? rows.length : null} shown={pageRows.length} />
        </Card>
        {selected ? <LeadDetail key={selected} id={selected} staff={staff.data ?? []} onChanged={list.reload} /> : (
          <Card><p className="text-sm text-muted-foreground">Select a lead to see details, notes and history.</p></Card>
        )}
      </div>
    </>
  );
}
