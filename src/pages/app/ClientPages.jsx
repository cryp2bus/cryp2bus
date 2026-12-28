import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ExternalLink, FileText, Plus, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CountryOptions, Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, DetailList, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useAppAuth, useLoad } from '@/components/app/AppAuth';
import { TotpEnroll } from '@/pages/app/AuthPages';
import { DataCard, InvitesCard, RatesCard } from '@/pages/app/TeamDeals';
import { BUSINESS_TYPES, MONTHLY_VOLUMES } from '@/lib/demo/config';
import {
  COMPANY_STATUS, KYB_DOCUMENTS, REQUEST_KINDS, REQUEST_STATUS, REQUIRED_DOC_IDS,
  canDo, formatAmount, formatDate, money, pairLabel,
} from '@/lib/c2b/config';
import { exactSelect } from '@/lib/c2b/exact';
import { ALLOWED_MIME, errorText, kickNotify, KYB_BUCKET, MAX_FILE_BYTES, supabase } from '@/lib/c2b/supabase';
import { cn } from '@/lib/utils';

export function useCompany() {
  return useLoad(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const company = must(await supabase.from('c2b_companies').select('*').maybeSingle());
    const documents = company
      ? must(await supabase.from('c2b_documents').select('*').eq('company_id', company.id).order('created_at'))
      : [];
    const member = session
      ? must(await supabase.from('c2b_members').select('*').eq('user_id', session.user.id).maybeSingle())
      : null;
    const invites = company ? [] : must(await supabase.from('c2b_invites').select('*').eq('status', 'pending').order('created_at'));
    return { company, documents, member, role: member?.role ?? null, invites };
  });
}

export function useRequests(limit) {
  return useLoad(async () => {
    let q = supabase.from('c2b_requests').select(exactSelect('*')).order('created_at', { ascending: false });
    if (limit) q = q.limit(limit);
    return must(await q);
  });
}

/** Onboarding progress for the client: what is done and what is left before the first request. */
function OnboardingProgress({ company, documents, role = null }) {
  const auth = useAppAuth();
  const extra = useLoad(async () => {
    if (!company) return { beneficiaries: [], requests: 0 };
    const beneficiaries = must(await supabase.from('c2b_beneficiaries').select('id,status').eq('company_id', company.id));
    const { count } = await supabase.from('c2b_requests').select('id', { count: 'exact', head: true }).eq('company_id', company.id);
    return { beneficiaries, requests: count ?? 0 };
  }, [company?.id]);
  const status = company?.status ?? 'none';
  // V64: a Viewer must not be offered the new request form from the First request step.
  const canTrade = canDo(role, 'trade');
  if (extra.loading && !extra.data) return <Card title="Onboarding progress"><Loading /></Card>;
  const docsDone = REQUIRED_DOC_IDS.every((id) => documents.some((d) => d.doc_type === id));
  const bens = extra.data?.beneficiaries ?? [];
  const benApproved = bens.some((b) => b.status === 'approved');
  const benPending = bens.some((b) => b.status === 'pending');
  const steps = [
    { id: 'account', label: 'Account and second factor', done: (auth.factors?.length ?? 0) > 0,
      hint: 'Turn on an authenticator app for sign-in.', to: '/app/security' },
    { id: 'profile', label: 'Company profile', done: status === 'approved' || Boolean(company?.registration_number && company?.registered_address),
      hint: 'Legal name, registration number and address.', to: '/app/company' },
    { id: 'documents', label: 'KYB documents', done: status === 'approved' || docsDone, hint: 'Upload the required company documents.', to: '/app/company' },
    { id: 'review', label: 'Compliance review', done: status === 'approved',
      hint: status === 'submitted' ? 'In review by our compliance team.' : status === 'rejected' ? 'Changes requested: see the reviewer comment.' : 'Send the profile for review when it is complete.',
      to: '/app/company' },
    { id: 'beneficiary', label: 'Wallet or bank account', done: benApproved,
      hint: benPending ? 'Waiting for our review.' : 'Add the wallet or IBAN you will use.', to: '/app/beneficiaries' },
    { id: 'request', label: 'First request', done: (extra.data?.requests ?? 0) > 0,
      hint: status !== 'approved' ? 'Available after approval.' : canTrade ? 'Ask for a quote.' : 'Read-only access: a company admin or trader sends requests.',
      to: status === 'approved' && canTrade ? '/app/requests?new=1' : status === 'approved' ? '/app/requests' : null },
  ];
  const done = steps.filter((x) => x.done).length;
  const next = steps.find((x) => !x.done);
  return (
    <Card title={`Onboarding progress · ${done} of ${steps.length} done`} action={next?.to ? <Button asChild size="sm" className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left"><Link to={next.to}>Next: {next.label}</Link></Button> : null}>
      <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
        <div className="h-full rounded-full bg-success" style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
      </div>
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="onboarding-progress">
        {steps.map((x) => (
          <li key={x.id} data-testid={`onboarding-${x.id}`} data-done={x.done ? 'yes' : 'no'}
            className={cn('flex gap-3 rounded-xl border px-3 py-3 text-sm', x.done ? 'border-success/40 bg-success/5' : 'border-border')}>
            <span className={cn('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border', x.done ? 'border-success bg-success text-graphite' : 'border-border')}>
              {x.done ? <Check className="h-3.5 w-3.5" /> : null}
            </span>
            <span className="min-w-0">
              <span className="block font-medium">{x.label}</span>
              <span className="block text-xs text-muted-foreground">
                {x.done ? 'Done' : x.to ? <Link className="hover:text-electric" to={x.to}>{x.hint}</Link> : x.hint}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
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
      {!company && c.data.invites.length ? <InvitesCard invites={c.data.invites} onDone={c.reload} /> : null}
      <OnboardingProgress company={company} documents={documents} role={c.data.role} />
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
          action={status === 'approved' && canDo(c.data.role, 'trade') ? <Button asChild size="sm"><Link to="/app/requests?new=1"><Plus className="h-4 w-4" />New</Link></Button> : null}
        >
          {r.loading && !r.data ? <Loading /> : <RequestList rows={r.data ?? []} compact />}
        </Card>
      </div>
      {status === 'approved' ? <RatesCard /> : null}
    </>
  );
}

const EMPTY_COMPANY = {
  legal_name: '', registration_number: '', country: '', registered_address: '', business_type: '', monthly_volume: '', contact_name: '', contact_phone: '',
};

const COMPANY_FIELD_LABELS = {
  legal_name: 'Legal company name', registration_number: 'Registration number', country: 'Country of registration',
  registered_address: 'Registered address', business_type: 'Business type', monthly_volume: 'Expected monthly volume',
  contact_name: 'Contact person', contact_phone: 'Contact phone',
};

function CompanyForm({ company, onSaved, onDirtyChange }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_COMPANY, ...(company ? Object.fromEntries(Object.keys(EMPTY_COMPANY).map((k) => [k, company[k] ?? ''])) : {}) }));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const set = (key) => (e) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: e.target.value }));
  };
  const savedValues = { ...EMPTY_COMPANY, ...(company ? Object.fromEntries(Object.keys(EMPTY_COMPANY).map((k) => [k, company[k] ?? ''])) : {}) };
  const dirtyFields = Object.keys(EMPTY_COMPANY).filter((k) => String(form[k] ?? '') !== String(savedValues[k] ?? ''));
  const dirty = dirtyFields.length > 0;
  useEffect(() => {
    onDirtyChange?.(dirty ? dirtyFields.map((k) => COMPANY_FIELD_LABELS[k]) : []);
    try {
      if (dirty) sessionStorage.setItem('c2b_unsaved_company', '1');
      else sessionStorage.removeItem('c2b_unsaved_company');
    } catch { /* ignore */ }
  }, [dirty, dirtyFields.join('|')]);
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
          <Field id="registered_address" label="Registered address"><TextArea id="registered_address" value={form.registered_address} onChange={set('registered_address')} /></Field>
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

export async function openSigned(path, bucket = KYB_BUCKET) {
  const win = window.open('', '_blank');
  if (win) win.opener = null;
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60);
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
              <button type="button" className="min-w-0 flex-1 break-all text-left hover:text-electric [overflow-wrap:anywhere]" onClick={() => openSigned(f.storage_path).catch((e) => setError(errorText(e)))}>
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
  const [unsavedFields, setUnsavedFields] = useState([]);
  if (c.loading && !c.data) return <Loading />;
  if (c.error) return <FormError message={errorText(c.error)} />;
  const { company, documents, role } = c.data;
  const status = company?.status ?? 'none';
  const editable = (!company || role === 'admin') && ['none', 'draft', 'rejected'].includes(status);
  const missing = REQUIRED_DOC_IDS.filter((id) => !documents.some((d) => d.doc_type === id));
  // After "changes needed" the client must change something (a document or the profile) before sending again.
  const reviewedAt = company?.reviewed_at ? new Date(company.reviewed_at).getTime() : 0;
  const changedSinceReview = status !== 'rejected' || !reviewedAt
    || documents.some((d) => new Date(d.created_at).getTime() > reviewedAt)
    || (company?.updated_at && new Date(company.updated_at).getTime() > reviewedAt + 1000);

  const submit = async () => {
    if (unsavedFields.length) {
      setSubmitError('Save your changes before submitting for review.');
      return;
    }
    setSubmitError('');
    setSubmitting(true);
    const { error } = await supabase.rpc('c2b_submit_company');
    setSubmitting(false);
    if (error) return setSubmitError(errorText(error));
    kickNotify();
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
          <CompanyForm key={company?.updated_at ?? 'new'} company={company} onSaved={c.reload} onDirtyChange={setUnsavedFields} />
        ) : (
          <DetailList items={[
            ['Legal name', company.legal_name], ['Registration number', company.registration_number], ['Country', company.country],
            ['Registered address', company.registered_address ? <span className="whitespace-pre-wrap">{company.registered_address}</span> : company.registered_address], ['Business type', company.business_type], ['Monthly volume', company.monthly_volume],
            ['Contact person', company.contact_name], ['Contact phone', company.contact_phone], ['Submitted', formatDate(company.submitted_at)],
          ]} />
        )}
        {!editable ? (
          <p className="mt-4 text-xs text-muted-foreground">
            {company && role !== 'admin' && ['draft', 'rejected'].includes(status)
              ? 'Only company admins can edit the profile and documents.'
              : 'The profile is locked while it is under review or approved. To change it, write to b2b@cryp2bus.com.'}
          </p>
        ) : null}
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
              : status === 'rejected' && !changedSinceReview
                ? 'This application was returned for changes. Replace the document or update the details mentioned in the reviewer comment before you submit again.'
                : unsavedFields.length
                  ? 'Save your changes before submitting for review.'
                  : 'Everything is in place. After you submit, the profile is locked until our compliance team decides.'}
          </p>
          {status === 'rejected' && !changedSinceReview ? (
            <p className="mt-2 text-sm text-amber-600" data-testid="resubmit-hint">Replace the document or update the details mentioned in the reviewer comment above, then submit again.</p>
          ) : null}
          {unsavedFields.length ? (
            <p className="mt-2 text-sm text-amber-600" data-testid="unsaved-company" role="status">
              Unsaved changes: {unsavedFields.join(', ')}. Use Save changes before submitting for review. These edits are not stored if you leave or the session ends.
            </p>
          ) : null}
          <Button className="mt-4" disabled={submitting || missing.length > 0 || !changedSinceReview || unsavedFields.length > 0} onClick={submit}>{submitting ? 'Submitting…' : 'Submit for review'}</Button>
        </Card>
      ) : null}
      {company && role === 'admin' ? <DataCard company={company} /> : null}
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
              <p className="text-sm font-medium"><Link className="hover:text-electric" to={`/app/requests/${r.id}`}>{REQUEST_KINDS[r.kind].label} · {formatAmount(r)}</Link></p>
              <p className="text-xs text-muted-foreground">{r.ref} · {pairLabel(r)} · {formatDate(r.created_at)}</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge meta={REQUEST_STATUS[r.status]} />
              {onCancel && ['pending', 'quoted'].includes(r.status) ? <Button size="sm" variant="ghost" onClick={() => onCancel(r)}>Cancel</Button> : null}
            </div>
          </div>
          {!compact ? (
            <div className="mt-2 space-y-1 text-xs text-muted-foreground">
              <p className="break-all">To: {r.destination}{r.network ? ` (${r.network})` : ''}{r.beneficiary ? ` · ${r.beneficiary}` : ''}</p>
              {r.status === 'quoted' ? <p className="text-electric">Quote: {money(r.quote_total_fiat, r.fiat)} · valid until {formatDate(r.quote_valid_until)}</p> : null}
              {r.status === 'executed' && r.tx_reference ? <p className="break-all text-success">Executed {formatDate(r.confirmed_at)} · Ref {r.tx_reference}</p> : null}
              {r.status === 'rejected' && r.reject_reason ? <p className="text-destructive">Reason: {r.reject_reason}</p> : null}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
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
