import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, DetailList, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useAppAuth, useLoad } from '@/components/app/AppAuth';
import { openSigned } from '@/pages/app/ClientPages';
import { ADMIN_REQUEST_STATUS, COMPANY_STATUS, KYB_DOCUMENTS, REQUEST_KINDS, formatAmount, formatDate, pairLabel } from '@/lib/c2b/config';
import { errorText, supabase } from '@/lib/c2b/supabase';

function useAdmins() {
  return useLoad(async () => {
    const rows = must(await supabase.from('c2b_admins').select('user_id,email'));
    return Object.fromEntries(rows.map((a) => [a.user_id, a.email]));
  });
}

function Stat({ label, value, to }) {
  return (
    <Link to={to} className="glass rounded-2xl p-5 transition-colors hover:border-electric/50">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-3xl font-semibold">{value ?? '—'}</p>
    </Link>
  );
}

export function AdminOverview() {
  const d = useLoad(async () => {
    const count = async (table, col, val) => (await supabase.from(table).select('id', { count: 'exact', head: true }).eq(col, val)).count;
    return {
      submitted: await count('c2b_companies', 'status', 'submitted'),
      pending: await count('c2b_requests', 'status', 'pending'),
      confirm: await count('c2b_requests', 'status', 'awaiting_confirmation'),
      approved: await count('c2b_companies', 'status', 'approved'),
    };
  });
  return (
    <>
      <PageHeading title="Back office" subtitle="KYB reviews and manual execution of client requests. Every action is recorded in the audit log." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Applications to review" value={d.data?.submitted} to="/app/admin/companies?status=submitted" />
        <Stat label="Pending requests" value={d.data?.pending} to="/app/admin/requests?status=pending" />
        <Stat label="Waiting for 2nd admin" value={d.data?.confirm} to="/app/admin/requests?status=awaiting_confirmation" />
        <Stat label="Approved companies" value={d.data?.approved} to="/app/admin/companies?status=approved" />
      </div>
      <Notice tone="muted">
        Execution rule: one admin records the manual transaction with its reference, a second admin checks it and confirms. Nobody can review or execute for a
        company they own.
      </Notice>
    </>
  );
}

function useStatusParam(defaultValue) {
  const [status, setStatusState] = useState(() => new URLSearchParams(window.location.search).get('status') || defaultValue);
  const setStatus = (value) => {
    setStatusState(value);
    const url = new URL(window.location.href);
    url.searchParams.set('status', value);
    window.history.replaceState(null, '', url);
  };
  return [status, setStatus];
}

export function AdminCompanies() {
  const [status, setStatus] = useStatusParam('submitted');
  const list = useLoad(async () => {
    let q = supabase.from('c2b_companies').select('id,legal_name,country,owner_email,status,submitted_at,created_at').order('submitted_at', { ascending: false, nullsFirst: false });
    if (status !== 'all') q = q.eq('status', status);
    return must(await q);
  }, [status]);
  return (
    <>
      <PageHeading
        title="Companies / KYB"
        action={
          <SelectInput id="status" className="w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="submitted">To review</option><option value="draft">Onboarding</option><option value="approved">Approved</option>
            <option value="rejected">Changes needed</option><option value="all">All</option>
          </SelectInput>
        }
      />
      <Card>
        {list.loading ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : !list.data.length ? (
          <p className="text-sm text-muted-foreground">Nothing here.</p>
        ) : (
          <ul className="divide-y divide-border">
            {list.data.map((c) => (
              <li key={c.id}>
                <Link to={`/app/admin/companies/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:text-electric">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{c.legal_name}</p>
                    <p className="truncate text-xs text-muted-foreground">{c.country || '—'} · {c.owner_email} · submitted {formatDate(c.submitted_at)}</p>
                  </div>
                  <Badge meta={COMPANY_STATUS[c.status]} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

export function AdminCompany() {
  const { id } = useParams();
  const auth = useAppAuth();
  const admins = useAdmins();
  const d = useLoad(async () => ({
    company: must(await supabase.from('c2b_companies').select('*').eq('id', id).single()),
    documents: must(await supabase.from('c2b_documents').select('*').eq('company_id', id).order('created_at')),
    requests: must(await supabase.from('c2b_requests').select('id,ref,kind,status,amount,amount_unit,asset,fiat,created_at').eq('company_id', id).order('created_at', { ascending: false }).limit(20)),
  }), [id]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <FormError message={errorText(d.error)} />;
  const { company, documents, requests } = d.data;
  const own = company.owner_id === auth.user.id;

  const decide = async (decision) => {
    setError('');
    if (decision === 'rejected' && reason.trim().length < 5) return setError('Write the reason the client will see (at least 5 characters).');
    if (!window.confirm(decision === 'approved' ? `Approve ${company.legal_name}?` : `Send ${company.legal_name} back for changes?`)) return;
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_admin_review_company', { p_company: company.id, p_decision: decision, p_reason: reason.trim() || null });
    setPending(false);
    if (err) return setError(errorText(err));
    setReason('');
    d.reload();
  };
  const open = async (doc) => {
    setError('');
    const { data: path, error: err } = await supabase.rpc('c2b_admin_open_document', { p_document: doc.id });
    if (err) return setError(errorText(err));
    openSigned(path).catch((e) => setError(errorText(e)));
  };

  return (
    <>
      <PageHeading title={company.legal_name} subtitle={`${company.owner_email} · created ${formatDate(company.created_at)}`} action={<Badge meta={COMPANY_STATUS[company.status]} className="self-start sm:self-auto" />} />
      <p><Link className="text-sm text-electric hover:underline" to="/app/admin/companies">← All companies</Link></p>
      <Card title="Company details">
        <DetailList items={[
          ['Registration number', company.registration_number], ['Country', company.country], ['Registered address', company.registered_address],
          ['Business type', company.business_type], ['Monthly volume', company.monthly_volume], ['Contact person', company.contact_name],
          ['Contact phone', company.contact_phone], ['Submitted', formatDate(company.submitted_at)],
          ['Last decision', company.reviewed_at ? `${COMPANY_STATUS[company.status].label} · ${formatDate(company.reviewed_at)} · ${admins.data?.[company.reviewed_by] ?? 'admin'}` : '—'],
          ['Reviewer comment', company.review_reason],
        ]} />
      </Card>
      <Card title="KYB documents">
        <p className="mb-3 text-xs text-muted-foreground">Opening a document is recorded in the audit log. Links expire after 60 seconds.</p>
        <ul className="divide-y divide-border">
          {KYB_DOCUMENTS.map((t) => {
            const files = documents.filter((x) => x.doc_type === t.id);
            return (
              <li key={t.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-sm font-medium">{t.label} {!files.length ? <span className="text-xs font-normal text-destructive">{t.optional ? '' : 'missing'}</span> : null}</p>
                {files.map((f) => (
                  <button key={f.id} type="button" onClick={() => open(f)} className="mt-1 flex w-full items-center gap-2 rounded-lg bg-secondary/50 px-3 py-1.5 text-left text-xs hover:text-electric">
                    <span className="min-w-0 flex-1 truncate">{f.file_name}</span>
                    <span className="text-muted-foreground">{formatDate(f.created_at)}</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                ))}
              </li>
            );
          })}
        </ul>
      </Card>
      {company.status === 'submitted' ? (
        <Card title="Decision">
          <FormError message={error} />
          {own ? (
            <Notice tone="amber">This is your own company. Another admin has to review it.</Notice>
          ) : (
            <div className="space-y-4">
              <Field id="reason" label="Comment for the client" hint="Required when sending back. Shown to the client.">
                <TextArea id="reason" className="min-h-20" value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-3">
                <Button disabled={pending} onClick={() => decide('approved')}>Approve</Button>
                <Button disabled={pending} variant="outline" onClick={() => decide('rejected')}>Send back for changes</Button>
              </div>
            </div>
          )}
        </Card>
      ) : <FormError message={error} />}
      <Card title="Requests">
        {!requests.length ? <p className="text-sm text-muted-foreground">No requests.</p> : (
          <ul className="space-y-2 text-sm">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{r.ref} · {REQUEST_KINDS[r.kind].label} · {formatAmount(r)}</span>
                <Badge meta={ADMIN_REQUEST_STATUS[r.status]} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function RequestActions({ request, me, adminEmails, onDone }) {
  const [tx, setTx] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const call = async (fn, args, confirmText) => {
    setError('');
    if (confirmText && !window.confirm(confirmText)) return;
    setPending(true);
    const { error: err } = await supabase.rpc(fn, args);
    setPending(false);
    if (err) return setError(errorText(err));
    setMode(null);
    onDone();
  };

  if (request.status === 'pending') {
    return (
      <div className="space-y-3">
        <FormError message={error} />
        {mode === 'execute' ? (
          <div className="space-y-3">
            <Field id={`tx-${request.id}`} label="Transaction hash or bank reference"><TextInput id={`tx-${request.id}`} value={tx} onChange={(e) => setTx(e.target.value)} /></Field>
            <Field id={`note-${request.id}`} label="Internal note (optional)"><TextInput id={`note-${request.id}`} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending || tx.trim().length < 4} onClick={() => call('c2b_admin_prepare_execution', { p_request: request.id, p_tx_reference: tx.trim(), p_note: note.trim() })}>
                Record execution
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Back</Button>
            </div>
            <p className="text-xs text-muted-foreground">A second admin must confirm before the client sees it as executed.</p>
          </div>
        ) : mode === 'reject' ? (
          <div className="space-y-3">
            <Field id={`rr-${request.id}`} label="Reason for the client"><TextInput id={`rr-${request.id}`} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="destructive" disabled={pending || reason.trim().length < 5} onClick={() => call('c2b_admin_reject_request', { p_request: request.id, p_reason: reason.trim() }, `Reject ${request.ref}?`)}>
                Reject request
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Back</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setMode('execute')}>I executed the transfer</Button>
            <Button size="sm" variant="outline" onClick={() => setMode('reject')}>Reject</Button>
          </div>
        )}
      </div>
    );
  }
  if (request.status === 'awaiting_confirmation') {
    const mine = request.prepared_by === me;
    return (
      <div className="space-y-3">
        <FormError message={error} />
        <p className="text-xs text-muted-foreground">
          Recorded by {adminEmails[request.prepared_by] ?? 'admin'} · {formatDate(request.prepared_at)} · Ref <span className="break-all text-foreground">{request.tx_reference}</span>
          {request.execution_note ? ` · ${request.execution_note}` : ''}
        </p>
        {mine ? (
          <Notice tone="amber">Waiting for a second admin to check and confirm.</Notice>
        ) : mode === 'return' ? (
          <div className="space-y-3">
            <Field id={`ret-${request.id}`} label="What is wrong?"><TextInput id={`ret-${request.id}`} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={pending || reason.trim().length < 5} onClick={() => call('c2b_admin_confirm_execution', { p_request: request.id, p_approve: false, p_reason: reason.trim() })}>Send back to pending</Button>
              <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Back</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending} onClick={() => call('c2b_admin_confirm_execution', { p_request: request.id, p_approve: true }, `Confirm that ${request.ref} was executed with reference ${request.tx_reference}?`)}>
              Confirm executed
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMode('return')}>Something is wrong</Button>
          </div>
        )}
      </div>
    );
  }
  return (
    <p className="text-xs text-muted-foreground">
      {request.status === 'executed' ? `Executed · ref ${request.tx_reference} · recorded by ${adminEmails[request.prepared_by] ?? 'admin'}, confirmed by ${adminEmails[request.confirmed_by] ?? 'admin'} · ${formatDate(request.confirmed_at)}` : null}
      {request.status === 'rejected' ? `Rejected: ${request.reject_reason}` : null}
      {request.status === 'cancelled' ? 'Cancelled by the client.' : null}
    </p>
  );
}

export function AdminRequests() {
  const auth = useAppAuth();
  const admins = useAdmins();
  const [status, setStatus] = useStatusParam('pending');
  const list = useLoad(async () => {
    let q = supabase.from('c2b_requests').select('*, c2b_companies(legal_name)').order('created_at', { ascending: status === 'pending' || status === 'awaiting_confirmation' });
    if (status !== 'all') q = q.eq('status', status);
    return must(await q.limit(200));
  }, [status]);
  return (
    <>
      <PageHeading
        title="Requests"
        subtitle="Execute manually, then record the reference. A second admin confirms."
        action={
          <SelectInput id="status" className="w-52" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">Pending</option><option value="awaiting_confirmation">Waiting for 2nd admin</option><option value="executed">Executed</option>
            <option value="rejected">Rejected</option><option value="cancelled">Cancelled</option><option value="all">All</option>
          </SelectInput>
        }
      />
      {list.loading ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : !list.data.length ? (
        <Card><p className="text-sm text-muted-foreground">Nothing here.</p></Card>
      ) : (
        <div className="space-y-3">
          {list.data.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{REQUEST_KINDS[r.kind].label} · {formatAmount(r)}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.ref} · <Link className="hover:text-electric" to={`/app/admin/companies/${r.company_id}`}>{r.c2b_companies?.legal_name}</Link> · {pairLabel(r)} · {formatDate(r.created_at)}
                  </p>
                </div>
                <Badge meta={ADMIN_REQUEST_STATUS[r.status]} />
              </div>
              <div className="mt-3 rounded-lg bg-secondary/40 px-3 py-2 text-xs">
                <p className="text-muted-foreground">{REQUEST_KINDS[r.kind].destination}{r.network ? ` · ${r.network}` : ''}</p>
                <p className="mt-0.5 break-all font-mono text-sm">{r.destination}</p>
                {r.beneficiary ? <p className="mt-1">Beneficiary: {r.beneficiary}</p> : null}
                {r.note ? <p className="mt-1 text-muted-foreground">Client note: {r.note}</p> : null}
              </div>
              <div className="mt-3"><RequestActions request={r} me={auth.user.id} adminEmails={admins.data ?? {}} onDone={list.reload} /></div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

const ACTION_LABELS = {
  'company.submitted': 'KYB submitted', 'company.approved': 'KYB approved', 'company.rejected': 'KYB sent back',
  'document.viewed': 'Document opened', 'request.created': 'Request created', 'request.cancelled': 'Request cancelled',
  'request.execution_recorded': 'Execution recorded', 'request.executed': 'Execution confirmed', 'request.execution_returned': 'Execution sent back',
  'request.rejected': 'Request rejected',
};

export function AdminAudit() {
  const list = useLoad(async () => must(await supabase.from('c2b_audit_log').select('*').order('at', { ascending: false }).limit(300)));
  return (
    <>
      <PageHeading title="Audit log" subtitle="Append-only record of client and admin actions. Nobody can edit or delete entries from the app." />
      <Card>
        {list.loading ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : !list.data.length ? (
          <p className="text-sm text-muted-foreground">No entries yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {list.data.map((e) => (
              <li key={e.id} className="py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{ACTION_LABELS[e.action] ?? e.action}</span>
                  <span className="text-xs text-muted-foreground">{formatDate(e.at)}</span>
                </div>
                <p className="mt-0.5 break-all text-xs text-muted-foreground">
                  {e.actor_role} · {e.actor_email}
                  {e.details?.ref ? ` · ${e.details.ref}` : ''}
                  {e.details?.tx_reference ? ` · ref ${e.details.tx_reference}` : ''}
                  {e.details?.reason ? ` · “${e.details.reason}”` : ''}
                  {e.details?.file ? ` · ${e.details.file}` : ''}
                  {e.company_id ? <> · <Link className="hover:text-electric" to={`/app/admin/companies/${e.company_id}`}>company</Link></> : null}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
