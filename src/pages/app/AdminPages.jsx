import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, DetailList, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useAppAuth, useLoad } from '@/components/app/AppAuth';
import { openSigned } from '@/pages/app/ClientPages';
import { AdminCompanyTeam, MarketHint } from '@/pages/app/TeamDeals';
import {
  ADMIN_REQUEST_STATUS, BENEFICIARY_STATUS, COMPANY_STATUS, CSV_HEADER, KYB_DOCUMENTS, REQUEST_KINDS,
  csvRow, downloadCsv, formatAmount, formatDate, money, pairLabel, adminLabel, quoteLines, quoteMode, quoteNumbers,
} from '@/lib/c2b/config';
import { INVOICE_BUCKET, errorText, kickNotify, supabase } from '@/lib/c2b/supabase';
import { HistoryTable, useHistoryFilter } from '@/pages/app/ClientMoney';
import { KybProviderCard, ScreeningPanel } from '@/components/app/CompliancePanels';
import { Download } from 'lucide-react';
import { staffCan, useStaffRoles } from '@/lib/c2b/staffRoles';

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
    const disputes = (await supabase.from('c2b_disputes').select('id', { count: 'exact', head: true }).in('status', ['open', 'resolution_proposed'])).count;
    const [submitted, pending, accepted, confirm, beneficiaries, fees] = await Promise.all([
      count('c2b_companies', 'status', 'submitted'), count('c2b_requests', 'status', 'pending'), count('c2b_requests', 'status', 'accepted'),
      count('c2b_requests', 'status', 'awaiting_confirmation'), count('c2b_beneficiaries', 'status', 'pending'), count('c2b_fee_changes', 'status', 'pending'),
    ]);
    return { submitted, pending, accepted, confirm, beneficiaries, fees, disputes };
  });
  return (
    <>
      <PageHeading title="Back office" subtitle="KYB reviews and manual execution of client requests. Every action is recorded in the audit log." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="KYB to review" value={d.data?.submitted} to="/app/admin/companies?status=submitted" />
        <Stat label="Wallets & IBANs to review" value={d.data?.beneficiaries} to="/app/admin/beneficiaries?status=pending" />
        <Stat label="Requests to quote" value={d.data?.pending} to="/app/admin/requests?status=pending" />
        <Stat label="Accepted, to execute" value={d.data?.accepted} to="/app/admin/requests?status=accepted" />
        <Stat label="Waiting for 2nd admin" value={d.data?.confirm} to="/app/admin/requests?status=awaiting_confirmation" />
        <Stat label="Fee change to approve" value={d.data?.fees} to="/app/admin/fees" />
        <Stat label="Open disputes" value={d.data?.disputes} to="/app/admin/disputes" />
      </div>
      <Notice tone="muted">
        Four-eyes rules: one admin records a manual transaction and a different admin confirms it; fee changes need a second admin; nobody reviews or executes
        for their own company or approves details they entered.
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
        {list.loading && !list.data ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : !list.data.length ? (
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
  const staffRoles = useStaffRoles();
  const auth = useAppAuth();
  const admins = useAdmins();
  const d = useLoad(async () => ({
    company: must(await supabase.from('c2b_companies').select('*').eq('id', id).single()),
    documents: must(await supabase.from('c2b_documents').select('*').eq('company_id', id).order('created_at')),
    requests: must(await supabase.from('c2b_requests').select('id,ref,kind,status,amount,amount_unit,asset,fiat,created_at').eq('company_id', id).order('created_at', { ascending: false }).limit(20)),
    kybCases: must(await supabase.from('c2b_kyb_cases').select('*').eq('company_id', id).order('created_at', { ascending: false })),
  }), [id]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <FormError message={errorText(d.error)} />;
  const { company, documents, requests, kybCases } = d.data;
  const own = company.owner_id === auth.user.id;

  const decide = async (decision) => {
    setError('');
    if (decision === 'rejected' && reason.trim().length < 5) return setError('Write the reason the client will see (at least 5 characters).');
    if (!window.confirm(decision === 'approved' ? `Approve ${company.legal_name}?` : `Send ${company.legal_name} back for changes?`)) return;
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_admin_review_company', { p_company: company.id, p_decision: decision, p_reason: reason.trim() || null });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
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
      <KybProviderCard company={company} cases={kybCases} onDone={d.reload} />
      {company.status === 'submitted' ? (
        <Card title="Decision">
          <FormError message={error} />
          {own ? (
            <Notice tone="amber">This is your own company. Another admin has to review it.</Notice>
          ) : !staffCan(staffRoles, ['compliance', 'admin']) ? (
            <p className={ROLE_HINT}>The KYB decision needs the compliance or admin role.</p>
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
      <AdminCompanyTeam company={company} />
      <Card title="Requests">
        {!requests.length ? <p className="text-sm text-muted-foreground">No requests.</p> : (
          <ul className="space-y-2 text-sm">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <Link className="hover:text-electric" to={`/app/admin/requests/${r.id}`}>{r.ref} · {REQUEST_KINDS[r.kind].label} · {formatAmount(r)}</Link>
                <Badge meta={ADMIN_REQUEST_STATUS[r.status]} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

const ROLE_HINT = 'text-xs text-muted-foreground';

function QuoteForm({ request, fees, onDone }) {
  const roles = useStaffRoles();
  const [rate, setRate] = useState('');
  const [fee, setFee] = useState(String(fees?.default_fee_pct ?? 0.5));
  const [spread, setSpread] = useState(String(fees?.default_spread_pct ?? 0));
  const [valid, setValid] = useState(String(fees?.quote_validity_minutes ?? 30));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const num = (v) => Number(String(v).replace(',', '.'));
  const preview = quoteNumbers({ kind: quoteMode(request), amount: Number(request.amount), unit: request.amount_unit, rate: num(rate), feePct: num(fee), spreadPct: num(spread) });
  const submit = async () => {
    setError('');
    if (!(num(rate) > 0)) return setError(`Enter the ${request.fiat} rate for 1 ${request.asset}.`);
    if (num(fee) < Number(fees?.min_fee_pct ?? 0.5)) return setError(`The fee cannot be below ${Number(fees?.min_fee_pct ?? 0.5)}%.`);
    if (!window.confirm(`Send the quote for ${request.ref}: total ${money(preview.total, request.fiat)}?`)) return;
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_admin_quote_request', { p_request: request.id, p_rate: num(rate), p_fee_pct: num(fee), p_spread_pct: num(spread), p_valid_minutes: Math.round(num(valid)) });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    onDone();
  };
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <FormError message={error} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field id={`rate-${request.id}`} label={`Rate, ${request.fiat} per ${request.asset}`}><TextInput id={`rate-${request.id}`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
        <Field id={`fee-${request.id}`} label={`Fee % (min ${Number(fees?.min_fee_pct ?? 0.5)})`}><TextInput id={`fee-${request.id}`} inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
        <Field id={`spread-${request.id}`} label="Spread %"><TextInput id={`spread-${request.id}`} inputMode="decimal" value={spread} onChange={(e) => setSpread(e.target.value)} /></Field>
        <Field id={`valid-${request.id}`} label="Valid, minutes"><TextInput id={`valid-${request.id}`} inputMode="numeric" value={valid} onChange={(e) => setValid(e.target.value)} /></Field>
      </div>
      <MarketHint asset={request.asset} fiat={request.fiat} onUse={setRate} />
      {preview ? (
        <p className="text-xs text-muted-foreground">
          Client price {preview.price.toLocaleString('en-GB', { maximumFractionDigits: 6 })} {request.fiat}
          {quoteLines(request, preview).map(([label, value, strong]) => (
            <span key={label} className={strong ? 'font-semibold text-foreground' : ''}> · {adminLabel(label)} {value}</span>
          ))}
        </p>
      ) : null}
      {staffCan(roles, ['ops', 'admin'])
        ? <Button size="sm" disabled={pending || !preview} onClick={submit}>{pending ? 'Sending…' : 'Send quote to client'}</Button>
        : <p className={ROLE_HINT}>Sending a quote needs the ops or admin role.</p>}
    </div>
  );
}

function RequestActions({ request, me, adminEmails, fees, onDone }) {
  const roles = useStaffRoles();
  const canMake = staffCan(roles, ['ops', 'admin']);
  const canCheck = staffCan(roles, ['compliance', 'admin']);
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
    kickNotify();
    setMode(null);
    onDone();
  };

  if (request.status === 'pending' || request.status === 'quoted') {
    const expired = request.status === 'quoted' && new Date(request.quote_valid_until) < new Date();
    return (
      <div className="space-y-3">
        <FormError message={error} />
        {request.status === 'quoted' ? (
          <p className="text-xs text-muted-foreground">
            Quoted by {adminEmails[request.quoted_by] ?? 'admin'} · {formatDate(request.quoted_at)} · total {money(request.quote_total_fiat, request.fiat)} ·{' '}
            {expired ? <span className="text-destructive">expired</span> : `valid until ${formatDate(request.quote_valid_until)}`}
          </p>
        ) : null}
        {request.status === 'pending' || expired ? (
          mode === 'reject' ? null : <QuoteForm request={request} fees={fees} onDone={onDone} />
        ) : <Notice tone="muted">Waiting for the client to accept the quote.</Notice>}
        {mode === 'reject' ? (
          <div className="space-y-3">
            <Field id={`rr-${request.id}`} label="Reason for the client"><TextInput id={`rr-${request.id}`} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="destructive" disabled={pending || reason.trim().length < 5} onClick={() => call('c2b_admin_reject_request', { p_request: request.id, p_reason: reason.trim() }, `Reject ${request.ref}?`)}>Reject request</Button>
              <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Back</Button>
            </div>
          </div>
        ) : <Button size="sm" variant="ghost" onClick={() => setMode('reject')}>Reject request…</Button>}
      </div>
    );
  }
  if (request.status === 'accepted') {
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
            {canMake ? <Button size="sm" onClick={() => setMode('execute')}>I executed the transfer</Button>
              : <p className={ROLE_HINT}>Recording the execution (maker) needs the ops or admin role.</p>}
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
          !canCheck ? <p className={ROLE_HINT}>Confirmation (checker) needs the compliance or admin role.</p> : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending} onClick={() => call('c2b_admin_confirm_execution', { p_request: request.id, p_approve: true }, `Confirm that ${request.ref} was executed with reference ${request.tx_reference}?`)}>
              Confirm executed
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMode('return')}>Something is wrong</Button>
          </div>
          )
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

async function openInvoice(r) {
  const { data: path, error } = await supabase.rpc('c2b_admin_open_invoice', { p_request: r.id });
  if (error) return window.alert(errorText(error));
  openSigned(path, INVOICE_BUCKET).catch((e) => window.alert(errorText(e)));
}

export function AdminRequests() {
  const auth = useAppAuth();
  const admins = useAdmins();
  const [status, setStatus] = useStatusParam('pending');
  const fees = useLoad(async () => must(await supabase.from('c2b_fee_settings').select('*').single()));
  const list = useLoad(async () => {
    let q = supabase.from('c2b_requests').select('*, c2b_companies(legal_name)').order('created_at', { ascending: status === 'pending' || status === 'awaiting_confirmation' });
    if (status !== 'all') q = q.eq('status', status);
    return must(await q.limit(200));
  }, [status]);
  return (
    <>
      <PageHeading
        title="Requests"
        subtitle="Quote, wait for the client to accept, execute manually, record the reference. A second admin confirms."
        action={
          <SelectInput id="status" className="w-52" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">To quote</option><option value="quoted">Quoted</option><option value="accepted">To execute</option>
            <option value="awaiting_confirmation">Waiting for 2nd admin</option><option value="executed">Executed</option>
            <option value="rejected">Rejected</option><option value="cancelled">Cancelled</option><option value="all">All</option>
          </SelectInput>
        }
      />
      {list.loading && !list.data ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : !list.data.length ? (
        <Card><p className="text-sm text-muted-foreground">Nothing here.</p></Card>
      ) : (
        <div className="space-y-3">
          {list.data.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium"><Link className="hover:text-electric" to={`/app/admin/requests/${r.id}`}>{REQUEST_KINDS[r.kind].label} · {formatAmount(r)}</Link></p>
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
                {r.invoice_path ? (
                  <button type="button" className="mt-1 text-electric hover:underline" onClick={() => openInvoice(r)}>
                    Invoice {r.invoice_number || ''} {r.invoice_date ? `· ${r.invoice_date}` : ''} · {r.invoice_name}
                  </button>
                ) : null}
                {r.quote_total_fiat && r.status !== 'quoted' ? (
                  <p className="mt-1">Accepted quote{quoteLines(r, { asset: r.quote_asset_amount, fiat: r.quote_fiat_amount, fee: r.quote_fee_amount, total: r.quote_total_fiat }).map(([label, value]) => ` · ${adminLabel(label)} ${value}`).join('')}</p>
                ) : null}
              </div>
              <div className="mt-3"><RequestActions request={r} me={auth.user.id} adminEmails={admins.data ?? {}} fees={fees.data} onDone={list.reload} /></div>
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
  'request.rejected': 'Request rejected', 'request.quoted': 'Quote sent', 'request.quote_accepted': 'Quote accepted',
  'beneficiary.added': 'Beneficiary added', 'beneficiary.approved': 'Beneficiary approved', 'beneficiary.rejected': 'Beneficiary rejected',
  'beneficiary.archived': 'Beneficiary archived', 'invoice.viewed': 'Invoice opened', 'fees.proposed': 'Fee change proposed',
  'fees.applied': 'Fee change applied', 'fees.rejected': 'Fee change rejected', 'fees.withdrawn': 'Fee change withdrawn',
  'member.invited': 'Colleague invited', 'member.joined': 'Member joined', 'member.invite_declined': 'Invitation declined',
  'member.invite_revoked': 'Invitation revoked', 'member.role_changed': 'Role changed', 'member.removed': 'Member removed', 'member.left': 'Member left',
  'dispute.opened': 'Dispute opened', 'dispute.withdrawn': 'Dispute withdrawn', 'dispute.resolution_proposed': 'Resolution proposed',
  'dispute.resolved': 'Dispute resolved', 'dispute.proposal_withdrawn': 'Resolution proposal withdrawn', 'dispute.proposal_returned': 'Resolution sent back',
  'request.expired': 'Request closed automatically', 'company.exported': 'Data exported by client', 'company.exported_by_admin': 'Data exported by admin',
  'company.erasure_requested': 'Deletion requested', 'retention.run': 'Retention job',
};

export function AdminAudit() {
  const list = useLoad(async () => must(await supabase.from('c2b_audit_log').select('*').order('at', { ascending: false }).limit(300)));
  return (
    <>
      <PageHeading title="Audit log" subtitle="Append-only record of client and admin actions. Nobody can edit or delete entries from the app." />
      <Card>
        {list.loading && !list.data ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : !list.data.length ? (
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
                  {e.details?.email ? ` · ${e.details.email}` : ''}
                  {e.details?.role ? ` · ${e.details.role}` : ''}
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

export function AdminBeneficiaries() {
  const [status, setStatus] = useStatusParam('pending');
  const [reasons, setReasons] = useState({});
  const [error, setError] = useState('');
  const auth = useAppAuth();
  const staffRoles = useStaffRoles();
  const canReview = staffCan(staffRoles, ['compliance', 'admin']);
  const list = useLoad(async () => {
    let q = supabase.from('c2b_beneficiaries').select('*, c2b_companies(legal_name, owner_id)').order('created_at', { ascending: true });
    if (status !== 'all') q = q.eq('status', status);
    const rows = must(await q.limit(300));
    const ids = rows.filter((b) => b.kind === 'wallet').map((b) => b.id);
    const scr = ids.length ? must(await supabase.from('c2b_screenings').select('*').eq('subject_type', 'beneficiary').in('subject_id', ids).order('created_at', { ascending: false })) : [];
    return rows.map((b) => ({ ...b, screenings: scr.filter((x) => x.subject_id === b.id) }));
  }, [status]);
  const decide = async (b, decision) => {
    setError('');
    const reason = (reasons[b.id] || '').trim();
    if (decision === 'rejected' && reason.length < 5) return setError('Write the reason the client will see (at least 5 characters).');
    if (!window.confirm(`${decision === 'approved' ? 'Approve' : 'Reject'} “${b.label}” of ${b.c2b_companies?.legal_name}?`)) return;
    const { error: err } = await supabase.rpc('c2b_admin_review_beneficiary', { p_beneficiary: b.id, p_decision: decision, p_reason: reason || null });
    if (err) return setError(errorText(err));
    kickNotify();
    list.reload();
  };
  return (
    <>
      <PageHeading
        title="Wallets & bank accounts"
        subtitle="Check that the holder matches the company (or the invoice for suppliers) before approving. Approved details are locked."
        action={
          <SelectInput id="status" className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">To review</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="archived">Archived</option><option value="all">All</option>
          </SelectInput>
        }
      />
      <FormError message={error} />
      {list.loading && !list.data ? <Loading /> : !list.data?.length ? <Card><p className="text-sm text-muted-foreground">Nothing here.</p></Card> : (
        <div className="space-y-3">
          {list.data.map((b) => (
            <Card key={b.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{b.label} · {b.kind === 'iban' ? 'Bank account' : 'Wallet'} · {b.is_own ? 'company’s own' : 'third party'}</p>
                  <p className="text-xs text-muted-foreground"><Link className="hover:text-electric" to={`/app/admin/companies/${b.company_id}`}>{b.c2b_companies?.legal_name}</Link> · added {formatDate(b.created_at)}</p>
                </div>
                <Badge meta={BENEFICIARY_STATUS[b.status]} />
              </div>
              <div className="mt-3 rounded-lg bg-secondary/40 px-3 py-2 text-xs">
                <p className="text-muted-foreground">Holder: <span className="text-foreground">{b.holder_name}</span>{b.bank_name ? ` · ${b.bank_name}` : ''}{b.bic ? ` · ${b.bic}` : ''}{b.network ? ` · ${b.network}` : ''}</p>
                <p className="mt-0.5 break-all font-mono text-sm">{b.kind === 'iban' ? b.iban : b.address}</p>
              </div>
              {b.kind === 'wallet' ? <ScreeningPanel subjectType="beneficiary" subjectId={b.id} rows={b.screenings} onDone={list.reload} title="KYT address screening" /> : null}
              {b.status === 'pending' ? (
                b.c2b_companies?.owner_id === auth.user.id || b.created_by === auth.user.id ? <Notice tone="amber">You added this yourself. Another admin has to review it.</Notice>
                : !canReview ? <p className={`mt-3 ${ROLE_HINT}`}>Reviewing wallets and IBANs needs the compliance or admin role.</p> : (
                  <div className="mt-3 space-y-3">
                    <Field id={`br-${b.id}`} label="Reason if rejected (shown to the client)">
                      <TextInput id={`br-${b.id}`} value={reasons[b.id] || ''} onChange={(e) => setReasons((r) => ({ ...r, [b.id]: e.target.value }))} />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => decide(b, 'approved')}>Approve</Button>
                      <Button size="sm" variant="outline" onClick={() => decide(b, 'rejected')}>Reject</Button>
                    </div>
                  </div>
                )
              ) : b.reviewed_at ? <p className="mt-2 text-xs text-muted-foreground">Reviewed {formatDate(b.reviewed_at)}{b.review_reason ? ` · “${b.review_reason}”` : ''}</p> : null}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

export function AdminFees() {
  const auth = useAppAuth();
  const staffRoles = useStaffRoles();
  const isAdminRole = staffCan(staffRoles, ['admin']);
  const admins = useAdmins();
  const d = useLoad(async () => ({
    settings: must(await supabase.from('c2b_fee_settings').select('*').single()),
    changes: must(await supabase.from('c2b_fee_changes').select('*').order('proposed_at', { ascending: false }).limit(20)),
  }));
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <FormError message={errorText(d.error)} />;
  const { settings, changes } = d.data;
  const pendingChange = changes.find((c) => c.status === 'pending');
  const f = form ?? { min: String(settings.min_fee_pct), def: String(settings.default_fee_pct), spread: String(settings.default_spread_pct), valid: String(settings.quote_validity_minutes), reason: '' };
  const set = (k) => (e) => setForm({ ...f, [k]: e.target.value });
  const propose = async () => {
    setError('');
    const n = (v) => Number(String(v).replace(',', '.'));
    if (f.reason.trim().length < 5) return setError('Explain the change (at least 5 characters).');
    const { error: err } = await supabase.rpc('c2b_admin_propose_fees', { p_min: n(f.min), p_default: n(f.def), p_spread: n(f.spread), p_validity: Math.round(n(f.valid)), p_reason: f.reason.trim() });
    if (err) return setError(errorText(err));
    kickNotify();
    setForm(null);
    d.reload();
  };
  const decide = async (approve) => {
    setError('');
    const { error: err } = await supabase.rpc('c2b_admin_decide_fees', { p_change: pendingChange.id, p_approve: approve });
    if (err) return setError(errorText(err));
    d.reload();
  };
  const mine = pendingChange?.proposed_by === auth.user.id;
  return (
    <>
      <PageHeading title="Fees" subtitle="Defaults for new quotes. Changes take effect only after a second admin approves them." />
      <Card title="Current settings">
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><p className="text-xs text-muted-foreground">Minimum fee</p><p className="font-display text-xl">{Number(settings.min_fee_pct)}%</p></div>
          <div><p className="text-xs text-muted-foreground">Default fee</p><p className="font-display text-xl">{Number(settings.default_fee_pct)}%</p></div>
          <div><p className="text-xs text-muted-foreground">Default spread</p><p className="font-display text-xl">{Number(settings.default_spread_pct)}%</p></div>
          <div><p className="text-xs text-muted-foreground">Quote valid for</p><p className="font-display text-xl">{settings.quote_validity_minutes} min</p></div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Last change {formatDate(settings.updated_at)}{settings.updated_by ? ` · approved by ${admins.data?.[settings.updated_by] ?? 'admin'}` : ''}</p>
      </Card>
      <FormError message={error} />
      {pendingChange ? (
        <Card title="Change waiting for approval">
          <p className="text-sm">Min {Number(pendingChange.min_fee_pct)}% · default {Number(pendingChange.default_fee_pct)}% · spread {Number(pendingChange.default_spread_pct)}% · valid {pendingChange.quote_validity_minutes} min</p>
          <p className="mt-1 text-xs text-muted-foreground">Proposed by {admins.data?.[pendingChange.proposed_by] ?? 'admin'} · {formatDate(pendingChange.proposed_at)} · “{pendingChange.reason}”</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {!isAdminRole ? <p className={ROLE_HINT}>Fee changes are decided by admins.</p> : mine ? <Button variant="outline" onClick={() => decide(false)}>Withdraw</Button> : (
              <>
                <Button onClick={() => decide(true)}>Approve and apply</Button>
                <Button variant="outline" onClick={() => decide(false)}>Reject</Button>
              </>
            )}
          </div>
          {mine ? <p className="mt-2 text-xs text-muted-foreground">A different admin has to approve it.</p> : null}
        </Card>
      ) : (
        <Card title="Propose a change">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field id="f-min" label="Minimum fee %"><TextInput id="f-min" inputMode="decimal" value={f.min} onChange={set('min')} /></Field>
            <Field id="f-def" label="Default fee %"><TextInput id="f-def" inputMode="decimal" value={f.def} onChange={set('def')} /></Field>
            <Field id="f-spread" label="Default spread %"><TextInput id="f-spread" inputMode="decimal" value={f.spread} onChange={set('spread')} /></Field>
            <Field id="f-valid" label="Quote valid, min"><TextInput id="f-valid" inputMode="numeric" value={f.valid} onChange={set('valid')} /></Field>
          </div>
          <div className="mt-3"><Field id="f-reason" label="Reason"><TextInput id="f-reason" value={f.reason} onChange={set('reason')} /></Field></div>
          {isAdminRole ? <Button className="mt-4" onClick={propose}>Send for approval</Button> : <p className={`mt-4 ${ROLE_HINT}`}>Fee changes are proposed by admins.</p>}
        </Card>
      )}
      <Card title="History">
        {!changes.length ? <p className="text-sm text-muted-foreground">No changes yet.</p> : (
          <ul className="divide-y divide-border text-sm">
            {changes.map((c) => (
              <li key={c.id} className="py-2">
                <p>{Number(c.min_fee_pct)}% / {Number(c.default_fee_pct)}% / spread {Number(c.default_spread_pct)}% / {c.quote_validity_minutes} min · <span className="text-muted-foreground">{c.status}</span></p>
                <p className="text-xs text-muted-foreground">{admins.data?.[c.proposed_by] ?? 'admin'} → {c.decided_by ? admins.data?.[c.decided_by] ?? 'admin' : '—'} · {formatDate(c.proposed_at)} · “{c.reason}”</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

export function AdminHistory() {
  const filter = useHistoryFilter();
  const list = useLoad(async () => must(await filter.apply(supabase.from('c2b_requests').select('*, c2b_companies(legal_name)').order('created_at', { ascending: false })).limit(2000)), [filter.key]);
  const exportCsv = () => downloadCsv(`cryp2bus-all-operations-${new Date().toISOString().slice(0, 10)}.csv`, [...CSV_HEADER, 'Company'],
    (list.data ?? []).map((r) => csvRow(r, r.c2b_companies?.legal_name ?? '')));
  return (
    <>
      <PageHeading title="Operations history" subtitle="All companies. Export for accounting and reconciliation."
        action={<Button variant="outline" disabled={!list.data?.length} onClick={exportCsv}><Download className="h-4 w-4" />Export CSV</Button>} />
      <Card>
        <div className="mb-4">{filter.controls}</div>
        {list.loading && !list.data ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : <HistoryTable rows={list.data} showCompany />}
      </Card>
    </>
  );
}

export function AdminEmails() {
  const list = useLoad(async () => must(await supabase.from('c2b_notifications').select('*').order('id', { ascending: false }).limit(200)));
  return (
    <>
      <PageHeading title="Emails" subtitle="Status emails to clients and admins. Until the sending domain is set up they are only logged here, nothing is sent." />
      <Card>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? <p className="text-sm text-muted-foreground">No emails yet.</p> : (
          <ul className="divide-y divide-border text-sm">
            {list.data.map((n) => (
              <li key={n.id} className="py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{n.subject}</span>
                  <span className="text-xs text-muted-foreground">{n.status} · {formatDate(n.created_at)}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">To {{ client: 'client', admin: 'admin', invite: 'invitee' }[n.audience] ?? n.audience} {n.to_email} · {n.body}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
