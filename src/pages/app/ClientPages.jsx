import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ExternalLink, FileText, Plus, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CountryOptions, Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, DetailList, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useAppAuth, useLoad } from '@/components/app/AppAuth';
import { TotpEnroll } from '@/pages/app/AuthPages';
import { BUSINESS_TYPES, MONTHLY_VOLUMES } from '@/lib/demo/config';
import {
  ASSETS, COMPANY_STATUS, FIAT, KYB_DOCUMENTS, NETWORKS, REQUEST_KINDS, REQUEST_STATUS, REQUIRED_DOC_IDS,
  formatAmount, formatDate, pairLabel,
} from '@/lib/c2b/config';
import { ALLOWED_MIME, errorText, KYB_BUCKET, MAX_FILE_BYTES, supabase } from '@/lib/c2b/supabase';
import { cn } from '@/lib/utils';

function useCompany() {
  return useLoad(async () => {
    const company = must(await supabase.from('c2b_companies').select('*').maybeSingle());
    const documents = company
      ? must(await supabase.from('c2b_documents').select('*').eq('company_id', company.id).order('created_at'))
      : [];
    return { company, documents };
  });
}

function useRequests(limit) {
  return useLoad(async () => {
    let q = supabase.from('c2b_requests').select('*').order('created_at', { ascending: false });
    if (limit) q = q.limit(limit);
    return must(await q);
  });
}

function Steps({ company, documents }) {
  const status = company?.status ?? 'none';
  const docsDone = REQUIRED_DOC_IDS.every((id) => documents.some((d) => d.doc_type === id));
  const steps = [
    { label: 'Company profile', done: Boolean(company?.registration_number && company?.registered_address) },
    { label: 'KYB documents', done: docsDone },
    { label: 'Compliance review', done: status === 'approved' },
    { label: 'Deals and payments', done: status === 'approved' },
  ];
  return (
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {steps.map((s) => (
        <li key={s.label} className={cn('rounded-xl border px-3 py-3 text-sm', s.done ? 'border-success/40 bg-success/5' : 'border-border')}>
          <span className={cn('mb-2 flex h-6 w-6 items-center justify-center rounded-full border', s.done ? 'border-success bg-success text-graphite' : 'border-border')}>
            {s.done ? <Check className="h-3.5 w-3.5" /> : null}
          </span>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

export function ClientOverview() {
  const c = useCompany();
  const r = useRequests(5);
  if (c.loading) return <Loading />;
  if (c.error) return <FormError message={errorText(c.error)} />;
  const { company, documents } = c.data;
  const status = company?.status ?? 'none';
  return (
    <>
      <PageHeading
        title={company?.legal_name || 'Welcome to Cryp2bus'}
        subtitle={COMPANY_STATUS[status].summary}
        action={<Badge meta={COMPANY_STATUS[status]} className="self-start sm:self-auto" />}
      />
      <Steps company={company} documents={documents} />
      {status === 'rejected' && company.review_reason ? (
        <Notice tone="red"><span className="font-semibold">Reviewer comment:</span> {company.review_reason}</Notice>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Onboarding">
          <p className="text-sm text-muted-foreground leading-relaxed">
            {status === 'approved'
              ? 'Your company is approved. Keep the company profile up to date and tell us about changes in ownership or directors.'
              : 'We need the company details and the KYB documents to open the account. Files are stored privately in the EU and are visible only to you and our compliance team.'}
          </p>
          <Button asChild className="mt-4"><Link to="/app/company">{status === 'none' ? 'Start onboarding' : 'Open company profile'}</Link></Button>
        </Card>
        <Card
          title="Recent requests"
          action={status === 'approved' ? <Button asChild size="sm"><Link to="/app/requests?new=1"><Plus className="h-4 w-4" />New</Link></Button> : null}
        >
          {r.loading ? <Loading /> : <RequestList rows={r.data ?? []} compact />}
        </Card>
      </div>
    </>
  );
}

const EMPTY_COMPANY = {
  legal_name: '', registration_number: '', country: '', registered_address: '', business_type: '', monthly_volume: '', contact_name: '', contact_phone: '',
};

function CompanyForm({ company, onSaved }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_COMPANY, ...(company ? Object.fromEntries(Object.keys(EMPTY_COMPANY).map((k) => [k, company[k] ?? ''])) : {}) }));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const set = (key) => (e) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: e.target.value }));
  };
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (form.legal_name.trim().length < 2) return setError('Enter the legal name of the company.');
    const payload = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]));
    setPending(true);
    const res = company
      ? await supabase.from('c2b_companies').update(payload).eq('id', company.id)
      : await supabase.from('c2b_companies').insert(payload);
    setPending(false);
    if (res.error) return setError(errorText(res.error));
    setSaved(true);
    onSaved();
  };
  return (
    <form className="space-y-4" noValidate onSubmit={submit}>
      <FormError message={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="legal_name" label="Legal company name"><TextInput id="legal_name" value={form.legal_name} onChange={set('legal_name')} /></Field>
        <Field id="registration_number" label="Registration number"><TextInput id="registration_number" value={form.registration_number} onChange={set('registration_number')} /></Field>
        <Field id="country" label="Country of registration">
          <SelectInput id="country" value={form.country} onChange={set('country')}><option value="">Select…</option><CountryOptions /></SelectInput>
        </Field>
        <Field id="business_type" label="Business type">
          <SelectInput id="business_type" value={form.business_type} onChange={set('business_type')}>
            <option value="">Select…</option>{BUSINESS_TYPES.map((t) => <option key={t}>{t}</option>)}
          </SelectInput>
        </Field>
        <div className="sm:col-span-2">
          <Field id="registered_address" label="Registered address"><TextInput id="registered_address" value={form.registered_address} onChange={set('registered_address')} /></Field>
        </div>
        <Field id="monthly_volume" label="Expected monthly volume">
          <SelectInput id="monthly_volume" value={form.monthly_volume} onChange={set('monthly_volume')}>
            <option value="">Select…</option>{MONTHLY_VOLUMES.map((t) => <option key={t}>{t}</option>)}
          </SelectInput>
        </Field>
        <Field id="contact_name" label="Contact person"><TextInput id="contact_name" value={form.contact_name} onChange={set('contact_name')} /></Field>
        <Field id="contact_phone" label="Contact phone"><TextInput id="contact_phone" type="tel" value={form.contact_phone} onChange={set('contact_phone')} /></Field>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>{pending ? 'Saving…' : company ? 'Save changes' : 'Create company profile'}</Button>
        {saved ? <span className="text-sm text-success">Saved</span> : null}
      </div>
    </form>
  );
}

export async function openSigned(path) {
  const win = window.open('', '_blank');
  if (win) win.opener = null;
  const { data, error } = await supabase.storage.from(KYB_BUCKET).createSignedUrl(path, 60);
  if (error) {
    win?.close();
    throw error;
  }
  if (win) win.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

function DocumentRow({ doc, company, files, editable, onChange }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const upload = async (file) => {
    setError('');
    if (!ALLOWED_MIME.includes(file.type)) return setError('Upload a PDF, PNG or JPG file.');
    if (file.size > MAX_FILE_BYTES) return setError('The file is larger than 10 MB.');
    setBusy(true);
    const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg';
    const path = `${company.id}/${doc.id}-${crypto.randomUUID()}.${ext}`;
    const up = await supabase.storage.from(KYB_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) {
      setBusy(false);
      return setError(errorText(up.error));
    }
    const row = await supabase.from('c2b_documents').insert({
      company_id: company.id, doc_type: doc.id, storage_path: path, file_name: file.name.slice(0, 200), size_bytes: file.size, mime_type: file.type,
    });
    if (row.error) {
      await supabase.storage.from(KYB_BUCKET).remove([path]);
      setError(errorText(row.error));
    }
    setBusy(false);
    onChange();
  };
  const remove = async (f) => {
    setBusy(true);
    const del = await supabase.from('c2b_documents').delete().eq('id', f.id);
    if (!del.error) await supabase.storage.from(KYB_BUCKET).remove([f.storage_path]);
    else setError(errorText(del.error));
    setBusy(false);
    onChange();
  };
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-medium">
            {files.length ? <Check className="h-4 w-4 text-success" /> : <FileText className="h-4 w-4 text-muted-foreground" />}
            {doc.label}
            {doc.optional ? <span className="text-xs font-normal text-muted-foreground">(optional)</span> : null}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{doc.hint}</p>
        </div>
        {editable ? (
          <>
            <input ref={input} type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) upload(file);
            }} />
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
              <Upload className="h-4 w-4" />{busy ? 'Uploading…' : 'Upload'}
            </Button>
          </>
        ) : null}
      </div>
      {files.length ? (
        <ul className="mt-2 space-y-1">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded-lg bg-secondary/50 px-3 py-1.5 text-xs">
              <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-electric" onClick={() => openSigned(f.storage_path).catch((e) => setError(errorText(e)))}>
                {f.file_name} <ExternalLink className="inline h-3 w-3" />
              </button>
              <span className="text-muted-foreground">{Math.ceil(f.size_bytes / 1024)} KB</span>
              {editable ? (
                <button type="button" aria-label={`Delete ${f.file_name}`} className="text-muted-foreground hover:text-destructive" onClick={() => remove(f)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="mt-1 text-xs text-destructive" role="alert">{error}</p> : null}
    </li>
  );
}

export function ClientCompany() {
  const c = useCompany();
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  if (c.loading && !c.data) return <Loading />;
  if (c.error) return <FormError message={errorText(c.error)} />;
  const { company, documents } = c.data;
  const status = company?.status ?? 'none';
  const editable = !company || ['draft', 'rejected'].includes(status);
  const missing = REQUIRED_DOC_IDS.filter((id) => !documents.some((d) => d.doc_type === id));

  const submit = async () => {
    setSubmitError('');
    setSubmitting(true);
    const { error } = await supabase.rpc('c2b_submit_company');
    setSubmitting(false);
    if (error) return setSubmitError(errorText(error));
    c.reload();
  };

  return (
    <>
      <PageHeading title="Company & KYB" subtitle={COMPANY_STATUS[status].summary} action={<Badge meta={COMPANY_STATUS[status]} className="self-start sm:self-auto" />} />
      {status === 'rejected' && company.review_reason ? (
        <Notice tone="red"><span className="font-semibold">Reviewer comment:</span> {company.review_reason}</Notice>
      ) : null}
      <Card title="Company details">
        {editable ? (
          <CompanyForm key={company?.updated_at ?? 'new'} company={company} onSaved={c.reload} />
        ) : (
          <DetailList items={[
            ['Legal name', company.legal_name], ['Registration number', company.registration_number], ['Country', company.country],
            ['Registered address', company.registered_address], ['Business type', company.business_type], ['Monthly volume', company.monthly_volume],
            ['Contact person', company.contact_name], ['Contact phone', company.contact_phone], ['Submitted', formatDate(company.submitted_at)],
          ]} />
        )}
        {!editable ? <p className="mt-4 text-xs text-muted-foreground">The profile is locked while it is under review or approved. To change it, write to b2b@cryp2bus.com.</p> : null}
      </Card>
      {company ? (
        <Card title="KYB documents">
          <p className="mb-4 text-sm text-muted-foreground leading-relaxed">
            PDF, PNG or JPG up to 10 MB each. Files are stored in a private EU storage and opened only through short-lived links by you and our compliance team.
          </p>
          <ul className="divide-y divide-border">
            {KYB_DOCUMENTS.map((doc) => (
              <DocumentRow key={doc.id} doc={doc} company={company} editable={editable} files={documents.filter((d) => d.doc_type === doc.id)} onChange={c.reload} />
            ))}
          </ul>
        </Card>
      ) : null}
      {company && editable ? (
        <Card title="Submit for review">
          <FormError message={submitError} />
          <p className="text-sm text-muted-foreground leading-relaxed">
            {missing.length
              ? `Still missing: ${missing.map((id) => KYB_DOCUMENTS.find((d) => d.id === id).label).join(', ')}.`
              : 'Everything is in place. After you submit, the profile is locked until our compliance team decides.'}
          </p>
          <Button className="mt-4" disabled={submitting || missing.length > 0} onClick={submit}>{submitting ? 'Submitting…' : 'Submit for review'}</Button>
        </Card>
      ) : null}
    </>
  );
}

export function RequestList({ rows, compact, onCancel }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No requests yet.</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id} className="py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">{REQUEST_KINDS[r.kind].label} · {formatAmount(r)}</p>
              <p className="text-xs text-muted-foreground">{r.ref} · {pairLabel(r)} · {formatDate(r.created_at)}</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge meta={REQUEST_STATUS[r.status]} />
              {onCancel && r.status === 'pending' ? <Button size="sm" variant="ghost" onClick={() => onCancel(r)}>Cancel</Button> : null}
            </div>
          </div>
          {!compact ? (
            <div className="mt-2 space-y-1 text-xs text-muted-foreground">
              <p className="break-all">To: {r.destination}{r.network ? ` (${r.network})` : ''}{r.beneficiary ? ` · ${r.beneficiary}` : ''}</p>
              {r.status === 'executed' && r.tx_reference ? <p className="break-all text-success">Executed {formatDate(r.confirmed_at)} · Ref {r.tx_reference}</p> : null}
              {r.status === 'rejected' && r.reject_reason ? <p className="text-destructive">Reason: {r.reject_reason}</p> : null}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

const EMPTY_REQUEST = { kind: 'buy', asset: 'USDT', fiat: 'EUR', amount: '', amount_unit: 'fiat', destination: '', network: '', beneficiary: '', note: '' };

function NewRequest({ onCreated, onClose }) {
  const [form, setForm] = useState(EMPTY_REQUEST);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const kind = REQUEST_KINDS[form.kind];
  const needsNetwork = form.kind !== 'sell';
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    const amount = Number(String(form.amount).replace(',', '.'));
    if (!(amount > 0)) return setError('Enter an amount greater than zero.');
    if (form.destination.trim().length < 5) return setError(`Enter the ${kind.destination.toLowerCase()}.`);
    if (needsNetwork && !form.network && form.kind === 'buy') return setError('Choose the network of the receiving wallet.');
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_create_request', {
      p_kind: form.kind, p_asset: form.asset, p_fiat: form.fiat, p_amount: amount, p_amount_unit: form.amount_unit,
      p_destination: form.destination, p_network: needsNetwork ? form.network : '', p_beneficiary: form.beneficiary, p_note: form.note,
    });
    setPending(false);
    if (err) return setError(errorText(err));
    onCreated();
  };
  return (
    <Card title="New request" action={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      <form className="space-y-4" noValidate onSubmit={submit}>
        <FormError message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="kind" label="Type">
            <SelectInput id="kind" value={form.kind} onChange={set('kind')}>
              {Object.entries(REQUEST_KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </SelectInput>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="asset" label="Crypto"><SelectInput id="asset" value={form.asset} onChange={set('asset')}>{ASSETS.map((a) => <option key={a}>{a}</option>)}</SelectInput></Field>
            <Field id="fiat" label="Currency"><SelectInput id="fiat" value={form.fiat} onChange={set('fiat')}>{FIAT.map((a) => <option key={a}>{a}</option>)}</SelectInput></Field>
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <Field id="amount" label="Amount"><TextInput id="amount" inputMode="decimal" value={form.amount} onChange={set('amount')} /></Field>
            <Field id="amount_unit" label="In">
              <SelectInput id="amount_unit" value={form.amount_unit} onChange={set('amount_unit')}>
                <option value="fiat">{form.fiat}</option><option value="asset">{form.asset}</option>
              </SelectInput>
            </Field>
          </div>
          {needsNetwork ? (
            <Field id="network" label="Network">
              <SelectInput id="network" value={form.network} onChange={set('network')}><option value="">Select…</option>{NETWORKS.map((n) => <option key={n}>{n}</option>)}</SelectInput>
            </Field>
          ) : <div className="hidden sm:block" />}
          <div className="sm:col-span-2">
            <Field id="destination" label={kind.destination} hint={kind.destinationHint}><TextInput id="destination" value={form.destination} onChange={set('destination')} /></Field>
          </div>
          {form.kind === 'payment' ? (
            <div className="sm:col-span-2">
              <Field id="beneficiary" label="Beneficiary name"><TextInput id="beneficiary" value={form.beneficiary} onChange={set('beneficiary')} /></Field>
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <Field id="note" label="Comment or invoice reference (optional)"><TextArea id="note" className="min-h-20" value={form.note} onChange={set('note')} /></Field>
          </div>
        </div>
        <Notice tone="muted">
          The request is not executed automatically. Our team confirms the final rate and fee (from 0.5%, plus spread), sends payment instructions if needed,
          carries out the transfer and marks the request as executed.
        </Notice>
        <Button type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send request'}</Button>
      </form>
    </Card>
  );
}

export function ClientRequests() {
  const c = useCompany();
  const r = useRequests();
  const [open, setOpen] = useState(() => new URLSearchParams(window.location.search).get('new') === '1');
  const [error, setError] = useState('');
  const approved = c.data?.company?.status === 'approved';
  const cancel = async (req) => {
    if (!window.confirm(`Cancel request ${req.ref}?`)) return;
    const { error: err } = await supabase.rpc('c2b_cancel_request', { p_request: req.id });
    if (err) setError(errorText(err));
    r.reload();
  };
  return (
    <>
      <PageHeading
        title="Requests"
        subtitle="Deal and payment requests. Each one stays pending until our team executes it."
        action={approved && !open ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New request</Button> : null}
      />
      {!c.loading && !approved ? <Notice tone="amber">Requests become available after the company is approved. <Link className="underline" to="/app/company">Open onboarding</Link></Notice> : null}
      {open && approved ? <NewRequest onClose={() => setOpen(false)} onCreated={() => { setOpen(false); r.reload(); }} /> : null}
      <FormError message={error} />
      <Card>{r.loading ? <Loading /> : <RequestList rows={r.data ?? []} onCancel={cancel} />}</Card>
    </>
  );
}

export function SecurityPage() {
  const auth = useAppAuth();
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState('');
  const [pw, setPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const disable = async () => {
    if (auth.isAdmin) return;
    if (!window.confirm('Turn off two-factor sign-in?')) return;
    for (const f of auth.factors) {
      const { error: err } = await supabase.auth.mfa.unenroll({ factorId: f.id });
      if (err) return setError(errorText(err));
    }
    await supabase.auth.refreshSession();
    auth.refresh();
  };
  const changePassword = async (event) => {
    event.preventDefault();
    setPwMsg('');
    if (pw.length < 12 || !/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return setPwMsg('Use at least 12 characters with upper and lower case letters and a number.');
    const { error: err } = await supabase.auth.updateUser({ password: pw });
    setPw('');
    setPwMsg(err ? errorText(err) : 'Password changed.');
  };
  return (
    <>
      <PageHeading title="Security" subtitle="Protect the account with a second factor." />
      <Card title="Two-factor sign-in">
        <FormError message={error} />
        {auth.mfa.hasFactor ? (
          <div className="space-y-3">
            <Notice tone="green">Two-factor sign-in is on. You will be asked for a code from your authenticator app at every sign-in.</Notice>
            {auth.isAdmin ? <p className="text-xs text-muted-foreground">Required for back-office accounts.</p> : <Button variant="outline" onClick={disable}>Turn off</Button>}
          </div>
        ) : enrolling ? (
          <div className="max-w-sm"><TotpEnroll onDone={() => { setEnrolling(false); auth.refresh(); }} /></div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Recommended for every account that can send requests.</p>
            <Button onClick={() => setEnrolling(true)}>Set up authenticator app</Button>
          </div>
        )}
      </Card>
      <Card title="Password">
        <form className="max-w-sm space-y-3" onSubmit={changePassword}>
          <Field id="newpw" label="New password"><TextInput id="newpw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          {pwMsg ? <p className="text-sm text-muted-foreground">{pwMsg}</p> : null}
          <Button type="submit" variant="outline">Change password</Button>
        </form>
      </Card>
    </>
  );
}
