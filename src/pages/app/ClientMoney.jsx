import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileText, Plus, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, SelectInput, TextArea, TextInput } from '@/components/demo/Fields';
import { Badge, Card, FormError, Loading, Notice, PageHeading } from '@/components/app/AppChrome';
import { must, useLoad } from '@/components/app/AppAuth';
import { openSigned, useCompany, useRequests } from '@/pages/app/ClientPages';
import { RatesCard } from '@/pages/app/TeamDeals';
import {
  ASSETS, BENEFICIARY_STATUS, CSV_HEADER, FIAT, NETWORKS, REQUEST_KINDS, REQUEST_STATUS,
  beneficiaryLine, canDo, crypto8, csvRow, downloadCsv, formatAmount, formatDate, money, pairLabel, quoteLines,
} from '@/lib/c2b/config';
import { ALLOWED_MIME, INVOICE_BUCKET, MAX_FILE_BYTES, errorText, kickNotify, supabase, validIban } from '@/lib/c2b/supabase';
import { useFeatureFlag } from '@/lib/c2b/marketplace';

export function useBeneficiaries() {
  return useLoad(async () => must(await supabase.from('c2b_beneficiaries').select('*').order('created_at', { ascending: false })));
}

function NotApproved({ company }) {
  if (company?.status === 'approved') return null;
  return <Notice tone="amber">Available after the company is approved. <Link className="underline" to="/app/company">Open onboarding</Link></Notice>;
}

// ---------- beneficiaries ----------

const EMPTY_BEN = { kind: 'wallet', label: '', holder: '', is_own: 'own', network: '', address: '', iban: '', bic: '', bank: '' };

function AddBeneficiary({ company, onDone, onClose }) {
  const [f, setF] = useState({ ...EMPTY_BEN, holder: company.legal_name });
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (f.label.trim().length < 2) return setError('Give it a short name, for example “Treasury USDT”.');
    if (f.holder.trim().length < 2) return setError('Enter the holder name.');
    if (f.kind === 'wallet') {
      if (!f.network) return setError('Choose the network.');
      if (f.address.trim().length < 20) return setError('Enter the full wallet address.');
    } else if (!validIban(f.iban)) return setError('The IBAN is not valid. Check it for typos.');
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_add_beneficiary', {
      p_kind: f.kind, p_label: f.label, p_holder: f.holder, p_is_own: f.is_own === 'own',
      p_network: f.network, p_address: f.address, p_iban: f.iban, p_bic: f.bic, p_bank: f.bank,
    });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    onDone();
  };
  return (
    <Card title="Add wallet or bank account" action={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      <form className="space-y-4" noValidate onSubmit={submit}>
        <FormError message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="kind" label="Type">
            <SelectInput id="kind" value={f.kind} onChange={set('kind')}><option value="wallet">Crypto wallet</option><option value="iban">Bank account (IBAN)</option></SelectInput>
          </Field>
          <Field id="is_own" label="Belongs to">
            <SelectInput id="is_own" value={f.is_own} onChange={set('is_own')}><option value="own">Our company</option><option value="third">A supplier or other company</option></SelectInput>
          </Field>
          <Field id="label" label="Name in the cabinet"><TextInput id="label" value={f.label} onChange={set('label')} /></Field>
          <Field id="holder" label={f.kind === 'iban' ? 'Account holder' : 'Wallet owner'}><TextInput id="holder" value={f.holder} onChange={set('holder')} /></Field>
          {f.kind === 'wallet' ? (
            <>
              <Field id="network" label="Network">
                <SelectInput id="network" value={f.network} onChange={set('network')}><option value="">Select…</option>{NETWORKS.map((n) => <option key={n}>{n}</option>)}</SelectInput>
              </Field>
              <Field id="address" label="Wallet address"><TextInput id="address" className="font-mono" value={f.address} onChange={set('address')} /></Field>
            </>
          ) : (
            <>
              <Field id="iban" label="IBAN"><TextInput id="iban" className="font-mono" value={f.iban} onChange={set('iban')} /></Field>
              <Field id="bic" label="BIC / SWIFT (optional)"><TextInput id="bic" value={f.bic} onChange={set('bic')} /></Field>
              <Field id="bank" label="Bank name (optional)"><TextInput id="bank" value={f.bank} onChange={set('bank')} /></Field>
            </>
          )}
        </div>
        <Notice tone="muted">Our team checks every new wallet and account before it can be used. Approved details cannot be edited: to change them, add new ones.</Notice>
        <Button type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send for review'}</Button>
      </form>
    </Card>
  );
}

export function ClientBeneficiaries() {
  const c = useCompany();
  const list = useBeneficiaries();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const company = c.data?.company;
  const manage = canDo(c.data?.role, 'manage');
  const archive = async (b) => {
    if (!window.confirm(`Archive “${b.label}”? It can no longer be used in new requests.`)) return;
    const { error: err } = await supabase.rpc('c2b_archive_beneficiary', { p_beneficiary: b.id });
    if (err) setError(errorText(err));
    list.reload();
  };
  return (
    <>
      <PageHeading
        title="Wallets & accounts"
        subtitle="Where we send crypto and payouts. Only approved entries can be used in requests."
        action={company?.status === 'approved' && manage && !open ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add</Button> : null}
      />
      {!c.loading ? <NotApproved company={company} /> : null}
      {company?.status === 'approved' && !manage ? <Notice tone="muted">Only company admins can add or archive wallets and accounts.</Notice> : null}
      {open && company ? <AddBeneficiary company={company} onClose={() => setOpen(false)} onDone={() => { setOpen(false); list.reload(); }} /> : null}
      <FormError message={error} />
      <Card>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? <p className="text-sm text-muted-foreground">Nothing added yet.</p> : (
          <ul className="divide-y divide-border">
            {list.data.map((b) => (
              <li key={b.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{b.label} <span className="text-xs font-normal text-muted-foreground">· {b.kind === 'iban' ? 'Bank account' : 'Wallet'} · {b.is_own ? 'own' : 'third party'}</span></p>
                    <p className="break-all font-mono text-xs text-muted-foreground">{b.kind === 'iban' ? `${b.iban}${b.bic ? ` · ${b.bic}` : ''}` : `${b.network} · ${b.address}`}</p>
                    <p className="text-xs text-muted-foreground">{b.holder_name}{b.bank_name ? ` · ${b.bank_name}` : ''}</p>
                    {b.status === 'rejected' && b.review_reason ? <p className="mt-1 text-xs text-destructive">Reason: {b.review_reason}</p> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge meta={BENEFICIARY_STATUS[b.status]} />
                    {b.status !== 'archived' && manage ? <Button size="sm" variant="ghost" onClick={() => archive(b)}>Archive</Button> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

// ---------- requests ----------

const EMPTY_REQUEST = { kind: 'buy', asset: 'USDT', fiat: 'EUR', amount: '', amount_unit: 'fiat', beneficiary: '', note: '', invoice_number: '', invoice_date: '' };

function InvoicePicker({ company, value, onChange, ocrOn = false }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pick = async (file) => {
    setError('');
    if (!ALLOWED_MIME.includes(file.type)) return setError('Upload a PDF, PNG or JPG file.');
    if (file.size > MAX_FILE_BYTES) return setError('The file is larger than 10 MB.');
    setBusy(true);
    const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg';
    const path = `${company.id}/invoice-${crypto.randomUUID()}.${ext}`;
    const up = await supabase.storage.from(INVOICE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    setBusy(false);
    if (up.error) return setError(errorText(up.error));
    if (value?.path) supabase.storage.from(INVOICE_BUCKET).remove([value.path]);
    onChange({ path, name: file.name.slice(0, 200) });
  };
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">Invoice (PDF, PNG or JPG, up to 10 MB)</p>
      <div className="flex flex-wrap items-center gap-3">
        <input ref={input} type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) pick(file);
        }} />
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <Upload className="h-4 w-4" />{busy ? 'Uploading…' : value ? 'Replace file' : 'Attach invoice'}
        </Button>
        {value ? <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"><FileText className="h-3.5 w-3.5" /><span className="truncate">{value.name}</span></span> : null}
      </div>
      <p className="text-xs text-muted-foreground" data-testid="invoice-hint">{ocrOn
        ? 'Stored privately in the EU. After upload you can let us read the invoice and suggest the values; you confirm them before sending.'
        : 'Stored privately in the EU. Fill in the invoice number and date yourself; nothing is read from the file automatically.'}</p>
      {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : null}
    </div>
  );
}


const norm = (v) => String(v ?? '').replace(/\s/g, '').toUpperCase();

/** Feature flag invoice_ocr: read the uploaded invoice and suggest values; the client confirms before they are used. */
function InvoiceOcrSuggestion({ invoice, beneficiaries, onApply }) {
  const [state, setState] = useState({ busy: false, error: '', data: null, applied: false });
  const read = async () => {
    setState({ busy: true, error: '', data: null, applied: false });
    const { data, error, response } = await supabase.functions.invoke('c2b-invoice-ocr', { body: { path: invoice.path } });
    if (error || !data?.extraction) {
      let message = '';
      try { message = (await response?.clone().json())?.error ?? ''; } catch { /* ignore */ }
      return setState({ busy: false, error: message || 'Could not read the invoice automatically. Fill in the details manually.', data: null, applied: false });
    }
    setState({ busy: false, error: '', data: data.extraction, applied: false });
  };
  const x = state.data;
  const match = x ? beneficiaries.find((b) => b.status === 'approved' && ((x.iban && b.kind === 'iban' && norm(b.iban) === norm(x.iban))
    || (x.wallet && b.kind === 'wallet' && norm(b.address) === norm(x.wallet)))) : null;
  const rows = x ? [
    ['Amount', x.amount ? `${x.amount}${x.currency ? ` ${x.currency}` : ''}` : null],
    ['Currency', x.currency],
    ['Supplier / beneficiary', x.beneficiary],
    ['IBAN', x.iban],
    ['Wallet', x.wallet],
    ['Invoice number', x.invoiceNumber],
    ['Invoice date', x.invoiceDate],
  ].filter(([, v]) => v) : [];
  return (
    <div className="mt-2 space-y-2" data-testid="invoice-ocr">
      {!x ? (
        <Button type="button" size="sm" variant="outline" disabled={state.busy} onClick={read} data-testid="invoice-ocr-read">
          {state.busy ? 'Reading invoice…' : 'Read invoice automatically'}
        </Button>
      ) : (
        <div className="rounded-lg border border-border bg-secondary/30 p-3 text-sm" data-testid="invoice-ocr-result">
          <p className="font-medium">Suggested from the invoice {x.provider === 'mock' ? '(demo reader)' : ''}</p>
          {rows.length ? (
            <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {rows.map(([k, v]) => (
                <div key={k} className="flex gap-2"><dt className="text-muted-foreground">{k}:</dt><dd className="break-all">{v}</dd></div>
              ))}
            </dl>
          ) : <p className="mt-1 text-muted-foreground">{x.note || 'Nothing could be read. Fill in the details manually.'}</p>}
          {x.iban || x.wallet ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {match ? `Matches your approved beneficiary: ${beneficiaryLine(match).slice(0, 80)}` : 'No approved beneficiary matches this IBAN / wallet. Add it under Wallets & accounts if needed.'}
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">Check the values against the invoice before you send the request.</p>
          <div className="mt-2 flex gap-2">
            {rows.length ? (
              <Button type="button" size="sm" disabled={state.applied} onClick={() => { onApply(x, match); setState((s) => ({ ...s, applied: true })); }} data-testid="invoice-ocr-apply">
                {state.applied ? 'Applied' : 'Use these values'}
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="ghost" onClick={() => setState({ busy: false, error: '', data: null, applied: false })}>Dismiss</Button>
          </div>
        </div>
      )}
      {state.error ? <p className="text-xs text-destructive" role="alert">{state.error}</p> : null}
    </div>
  );
}

function NewRequest({ company, beneficiaries, onCreated, onClose }) {
  const [form, setForm] = useState(EMPTY_REQUEST);
  const [invoice, setInvoice] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value, ...(key === 'kind' ? { beneficiary: '' } : {}) }));
  const kind = REQUEST_KINDS[form.kind];
  const options = beneficiaries.filter((b) => b.status === 'approved' && kind.kinds.includes(b.kind));
  const selected = options.find((b) => b.id === form.beneficiary);
  const bankPayout = form.kind === 'payment' && selected?.kind === 'iban';
  const ocrOn = useFeatureFlag('invoice_ocr');
  const applyOcr = (x, match) => setForm((f) => ({
    ...f,
    amount: x.amount ? String(x.amount) : f.amount,
    amount_unit: x.amount ? 'fiat' : f.amount_unit,
    fiat: x.currency && FIAT.includes(x.currency) ? x.currency : f.fiat,
    invoice_number: x.invoiceNumber || f.invoice_number,
    invoice_date: x.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(x.invoiceDate) ? x.invoiceDate : f.invoice_date,
    beneficiary: match ? match.id : f.beneficiary,
  }));
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    const amount = Number(String(form.amount).replace(',', '.'));
    if (!(amount > 0)) return setError('Enter an amount greater than zero.');
    if (!form.beneficiary) return setError(`Choose the ${kind.destination.toLowerCase()}.`);
    if (form.kind === 'payment' && !invoice) return setError('Attach the invoice.');
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_create_request', {
      p_kind: form.kind, p_asset: form.asset, p_fiat: form.fiat, p_amount: amount, p_amount_unit: bankPayout ? 'fiat' : form.amount_unit, p_beneficiary: form.beneficiary, p_note: form.note,
      p_invoice_path: form.kind === 'payment' ? invoice.path : null, p_invoice_name: form.kind === 'payment' ? invoice.name : null,
      p_invoice_number: form.kind === 'payment' ? form.invoice_number : '', p_invoice_date: form.kind === 'payment' && form.invoice_date ? form.invoice_date : null,
    });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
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
              <SelectInput id="amount_unit" value={bankPayout ? 'fiat' : form.amount_unit} disabled={bankPayout} onChange={set('amount_unit')}>
                <option value="fiat">{form.fiat}</option><option value="asset">{form.asset}</option>
              </SelectInput>
            </Field>
          </div>
          <Field id="beneficiary" label={kind.destination} hint={options.length ? kind.destinationHint : undefined}>
            <SelectInput id="beneficiary" value={form.beneficiary} onChange={set('beneficiary')}>
              <option value="">{options.length ? 'Select…' : 'Nothing approved yet'}</option>
              {options.map((b) => <option key={b.id} value={b.id}>{beneficiaryLine(b).slice(0, 70)}</option>)}
            </SelectInput>
          </Field>
          {!options.length ? (
            <div className="sm:col-span-2"><Notice tone="amber">Add a {kind.kinds.includes('iban') && !kind.kinds.includes('wallet') ? 'bank account' : 'wallet'} under <Link className="underline" to="/app/beneficiaries">Wallets & accounts</Link> and wait for approval.</Notice></div>
          ) : null}
          {bankPayout ? (
            <div className="sm:col-span-2"><Notice tone="muted">The supplier receives exactly this amount in {form.fiat}. You send {form.asset}; the fee comes on top.</Notice></div>
          ) : null}
          {form.kind === 'payment' ? (
            <>
              <div className="sm:col-span-2">
                <InvoicePicker company={company} value={invoice} onChange={setInvoice} ocrOn={ocrOn} />
                {ocrOn && invoice ? <InvoiceOcrSuggestion key={invoice.path} invoice={invoice} beneficiaries={beneficiaries} onApply={applyOcr} /> : null}
              </div>
              <Field id="invoice_number" label="Invoice number"><TextInput id="invoice_number" value={form.invoice_number} onChange={set('invoice_number')} /></Field>
              <Field id="invoice_date" label="Invoice date"><TextInput id="invoice_date" type="date" value={form.invoice_date} onChange={set('invoice_date')} /></Field>
            </>
          ) : null}
          <div className="sm:col-span-2">
            <Field id="note" label="Comment (optional)"><TextArea id="note" className="min-h-20" value={form.note} onChange={set('note')} /></Field>
          </div>
        </div>
        <Notice tone="muted">
          Next step: our team sends you a quote with the rate, fee (from 0.5%) and spread. Nothing is executed until you accept it. Transfers are carried out
          manually by our team and the request is marked as executed afterwards.
        </Notice>
        <Button type="submit" disabled={pending}>{pending ? 'Sending…' : 'Request a quote'}</Button>
      </form>
    </Card>
  );
}

function QuoteCard({ r, onDone, trade }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const expired = new Date(r.quote_valid_until) < new Date();
  const act = async (fn, text) => {
    if (!window.confirm(text)) return;
    setPending(true);
    const { error: err } = await supabase.rpc(fn, { p_request: r.id });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    onDone();
  };
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">Quote for {r.ref} · {REQUEST_KINDS[r.kind].label}</p>
          <p className="text-xs text-muted-foreground">{pairLabel(r)} · {expired ? 'expired' : `valid until ${formatDate(r.quote_valid_until)}`}</p>
        </div>
        <Badge meta={expired ? { label: 'Expired', tone: 'muted' } : REQUEST_STATUS.quoted} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted-foreground">Price per {r.asset}</dt><dd>{Number(r.quote_price).toLocaleString('en-GB', { maximumFractionDigits: 6 })} {r.fiat}</dd></div>
        {quoteLines(r, { asset: r.quote_asset_amount, fiat: r.quote_fiat_amount, fee: r.quote_fee_amount, total: r.quote_total_fiat }).map(([label, value, strong]) => (
          <div key={label}><dt className="text-xs text-muted-foreground">{label}{label === 'Fee' ? ` (${Number(r.quote_fee_pct)}%)` : ''}</dt><dd className={strong ? 'font-semibold' : ''}>{value}</dd></div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">To: {r.beneficiary} · <span className="break-all">{r.destination}</span>. Spread of {Number(r.quote_spread_pct)}% is included in the price.</p>
      <FormError message={error} />
      {!trade ? <p className="mt-4 text-sm text-muted-foreground">A company admin or trader can accept or decline the quote.</p> : (
      <div className="mt-4 flex flex-wrap gap-2">
        {!expired ? <Button disabled={pending} onClick={() => act('c2b_accept_quote', `Accept the quote for ${r.ref}: ${money(r.quote_total_fiat, r.fiat)}?`)}>Accept quote</Button> : <p className="text-sm text-muted-foreground">We will send a new quote.</p>}
        <Button variant="outline" disabled={pending} onClick={() => act('c2b_cancel_request', `Cancel request ${r.ref}?`)}>Decline and cancel</Button>
      </div>
      )}
    </Card>
  );
}

export function ClientRequests() {
  const c = useCompany();
  const r = useRequests(50);
  const ben = useBeneficiaries();
  const [open, setOpen] = useState(() => new URLSearchParams(window.location.search).get('new') === '1');
  const company = c.data?.company;
  const approved = company?.status === 'approved';
  const trade = canDo(c.data?.role, 'trade');
  const quotes = (r.data ?? []).filter((x) => x.status === 'quoted');
  const others = (r.data ?? []).filter((x) => x.status !== 'quoted');
  const cancel = async (req) => {
    if (!window.confirm(`Cancel request ${req.ref}?`)) return;
    await supabase.rpc('c2b_cancel_request', { p_request: req.id });
    r.reload();
  };
  return (
    <>
      <PageHeading
        title="Requests"
        subtitle="Request a quote, accept it, and our team executes the transfer."
        action={approved && trade && !open ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New request</Button> : null}
      />
      {!c.loading ? <NotApproved company={company} /> : null}
      {open && approved ? <NewRequest company={company} beneficiaries={ben.data ?? []} onClose={() => setOpen(false)} onCreated={() => { setOpen(false); r.reload(); }} /> : null}
      {quotes.map((q) => <QuoteCard key={q.id} r={q} trade={trade} onDone={r.reload} />)}
      {approved ? <RatesCard /> : null}
      <Card title="Latest requests" action={<Button asChild size="sm" variant="ghost"><Link to="/app/history">Full history</Link></Button>}>
        {r.loading && !r.data ? <Loading /> : !others.length ? <p className="text-sm text-muted-foreground">No requests yet.</p> : (
          <ul className="divide-y divide-border">
            {others.map((x) => (
              <li key={x.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium"><Link className="hover:text-electric" to={`/app/requests/${x.id}`}>{REQUEST_KINDS[x.kind].label} · {formatAmount(x)}</Link></p>
                    <p className="text-xs text-muted-foreground">{x.ref} · {pairLabel(x)} · {formatDate(x.created_at)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge meta={REQUEST_STATUS[x.status]} />
                    {x.status === 'pending' && trade ? <Button size="sm" variant="ghost" onClick={() => cancel(x)}>Cancel</Button> : null}
                    <Button asChild size="sm" variant="ghost"><Link to={`/app/requests/${x.id}`}>Open</Link></Button>
                  </div>
                </div>
                <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  <p className="break-all">To: {x.beneficiary} · {x.destination}{x.network ? ` (${x.network})` : ''}</p>
                  {x.quote_total_fiat && ['accepted', 'awaiting_confirmation', 'executed'].includes(x.status) ? <p>Total {money(x.quote_total_fiat, x.fiat)} · {crypto8(x.quote_asset_amount, x.asset)}</p> : null}
                  {x.invoice_path ? <button type="button" className="hover:text-electric" onClick={() => openSigned(x.invoice_path, INVOICE_BUCKET).catch(() => {})}>Invoice {x.invoice_number || x.invoice_name}</button> : null}
                  {x.status === 'executed' ? <p className="break-all text-success">Executed {formatDate(x.confirmed_at)} · Ref {x.tx_reference}</p> : null}
                  {x.status === 'rejected' && x.reject_reason ? <p className="text-destructive">Reason: {x.reject_reason}</p> : null}
                  {x.status === 'cancelled' && x.cancel_reason === 'expired' ? <p>Closed automatically after no activity.</p> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

// ---------- history ----------

export function HistoryTable({ rows, showCompany }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No operations for this filter.</p>;
  return (
    <div className="-mx-5 overflow-x-auto sm:mx-0">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Reference</th>
            {showCompany ? <th className="px-3 py-2 font-medium">Company</th> : null}
            <th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium text-right">Crypto</th>
            <th className="px-3 py-2 font-medium text-right">Total</th><th className="px-3 py-2 font-medium text-right">Fee</th><th className="px-3 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-border/60 last:border-0">
              <td className="whitespace-nowrap px-3 py-2 text-xs">{formatDate(r.created_at)}</td>
              <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{r.ref}</td>
              {showCompany ? <td className="px-3 py-2 text-xs">{r.c2b_companies?.legal_name}</td> : null}
              <td className="px-3 py-2">{REQUEST_KINDS[r.kind].label}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right">{r.quote_asset_amount ? crypto8(r.quote_asset_amount, r.asset) : r.amount_unit === 'asset' ? crypto8(r.amount, r.asset) : '—'}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right">{r.quote_total_fiat ? money(r.quote_total_fiat, r.fiat) : r.amount_unit === 'fiat' ? money(r.amount, r.fiat) : '—'}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right">{r.quote_fee_amount ? money(r.quote_fee_amount, r.fiat) : '—'}</td>
              <td className="px-3 py-2"><Badge meta={REQUEST_STATUS[r.status]} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function useHistoryFilter() {
  const [status, setStatus] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const apply = (q) => {
    let x = q;
    if (status !== 'all') x = x.eq('status', status);
    if (from) x = x.gte('created_at', `${from}T00:00:00Z`);
    if (to) x = x.lte('created_at', `${to}T23:59:59Z`);
    return x;
  };
  const controls = (
    <div className="flex flex-wrap items-end gap-3">
      <Field id="h-status" label="Status">
        <SelectInput id="h-status" className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">All</option>{Object.entries(REQUEST_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </SelectInput>
      </Field>
      <Field id="h-from" label="From"><TextInput id="h-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field id="h-to" label="To"><TextInput id="h-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
    </div>
  );
  return { key: `${status}|${from}|${to}`, apply, controls };
}

export function ClientHistory() {
  const filter = useHistoryFilter();
  const list = useLoad(async () => must(await filter.apply(supabase.from('c2b_requests').select('*').order('created_at', { ascending: false })).limit(1000)), [filter.key]);
  const exportCsv = () => downloadCsv(`cryp2bus-operations-${new Date().toISOString().slice(0, 10)}.csv`, CSV_HEADER, (list.data ?? []).map((r) => csvRow(r)));
  return (
    <>
      <PageHeading
        title="History"
        subtitle="All requests and executed operations of your company."
        action={<Button variant="outline" disabled={!list.data?.length} onClick={exportCsv}><Download className="h-4 w-4" />Export CSV</Button>}
      />
      <Card>
        <div className="mb-4">{filter.controls}</div>
        {list.loading && !list.data ? <Loading /> : list.error ? <FormError message={errorText(list.error)} /> : <HistoryTable rows={list.data} />}
      </Card>
    </>
  );
}
