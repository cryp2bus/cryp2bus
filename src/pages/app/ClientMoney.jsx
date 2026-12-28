import { useEffect, useRef, useState } from 'react';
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
  beneficiaryLine, canDo, cryptoExact, csvRow, feeText, fiatAmount, priceFmt, downloadCsv, formatAmount, formatDate, utcOffsetLabel, money, pairLabel, quoteLines,
} from '@/lib/c2b/config';
import { accountTail, exactSelect, exactValue, hasAmount, historyPeriodColumns } from '@/lib/c2b/exact';
import { ASSET_DECIMALS, decimalPlaces, nbspUnit, parseDecimal, walletMatchesAsset } from '@/lib/c2b/numbers';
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
            <SelectInput id="is_own" value={f.is_own} onChange={(e) => {
              // V07: the holder follows the owner: cleared for a third party, our company name for our own.
              const is_own = e.target.value;
              setF((x) => (is_own === x.is_own ? x : { ...x, is_own, holder: is_own === 'own' ? company.legal_name : '' }));
            }}><option value="own">Our company</option><option value="third">A supplier or other company</option></SelectInput>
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

function InvoicePicker({ company, value, onChange, ocrOn = false, onBusy, onError }) {
  const input = useRef(null);
  const [busy, setBusyState] = useState(false);
  const [error, setErrorState] = useState('');
  const setBusy = (v) => { setBusyState(v); onBusy?.(v); };
  const setError = (v) => { setErrorState(v); onError?.(v); };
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
        {value ? <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"><FileText className="h-3.5 w-3.5" /><span className="truncate" data-testid="invoice-file-name">Attached: {value.name}</span></span> : null}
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
function InvoiceOcrSuggestion({ invoice, beneficiaries, onApply, onRead }) {
  const [state, setState] = useState({ busy: false, error: '', data: null, applied: false });
  const read = async () => {
    setState({ busy: true, error: '', data: null, applied: false });
    const { data, error, response } = await supabase.functions.invoke('c2b-invoice-ocr', { body: { path: invoice.path } });
    if (error || !data?.extraction) {
      let message = '';
      try { message = (await response?.clone().json())?.error ?? ''; } catch { /* ignore */ }
      if (message) message = errorText({ message }) + (/rate limit/i.test(message) ? ' The fields below still show the values of this file; you can fill them in manually.' : '');
      return setState({ busy: false, error: message || 'Could not read the invoice automatically. Fill in the details manually.', data: null, applied: false });
    }
    setState({ busy: false, error: '', data: data.extraction, applied: false });
    onRead?.(data.extraction);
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
      <p className="sr-only" role="status" aria-live="polite" data-testid="invoice-ocr-status">
        {state.busy ? 'Reading the invoice…' : x ? `Invoice read. ${rows.length ? `${rows.length} value${rows.length === 1 ? '' : 's'} suggested.` : 'No values could be read.'}` : ''}
      </p>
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
          {x.warnings?.length ? <p className="mt-2 text-xs text-amber-600" role="alert" data-testid="invoice-ocr-warning">{nbspUnit(x.warnings.join(' '))}</p> : null}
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
  // Recipient the attached invoice was prepared for (duplicate / mismatch hint).
  const [invoiceFor, setInvoiceFor] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const formRef = useRef(null);
  // V68 / V69: validation messages live next to their field.
  const [fieldErrors, setFieldErrors] = useState({});
  // V03 / V04: explain why the amount was cleared after its unit changed.
  const [unitHint, setUnitHint] = useState('');
  // V71: the wallet that was reset because its network cannot carry the new asset.
  const [walletReset, setWalletReset] = useState(null);
  // V47: recipient confirmed for the attached invoice after the recipient changed ("<path>|<beneficiary>").
  const [recipientAck, setRecipientAck] = useState('');
  // V48 / V86: upload state of the invoice picker.
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [uploadError, setUploadError] = useState('');
  // V86: keep the upload error inside the visible area above the on-screen keyboard.
  const [viewportBottom, setViewportBottom] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv || !uploadError) return undefined;
    const update = () => setViewportBottom(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); };
  }, [uploadError]);
  // V49 / V50 / V65: what the reader found in the attached file.
  const [ocr, setOcr] = useState(null);
  const unitOf = (f) => {
    const b = beneficiaries.find((x) => x.id === f.beneficiary);
    const bank = f.kind === 'payment' && b?.kind === 'iban';
    const unit = bank ? 'fiat' : f.amount_unit;
    return { unit, code: unit === 'asset' ? f.asset : f.fiat, bank };
  };
  const set = (key) => (e) => {
    const value = e.target.value;
    setError('');
    const before = form;
    const next = { ...before, [key]: value };
    if (key === 'kind') next.beneficiary = '';
    // A wallet that cannot receive the new asset must not stay selected.
    let reset = null;
    if ((key === 'asset' || key === 'kind') && next.beneficiary) {
      const b = beneficiaries.find((x) => x.id === next.beneficiary);
      if (b?.kind === 'wallet' && !walletMatchesAsset(next.asset, b.network)) { reset = b; next.beneficiary = ''; }
    }
    if (key === 'asset' || key === 'kind') setWalletReset(reset);
    if (key === 'beneficiary') setWalletReset(null);
    const u0 = unitOf(before);
    // V04: a bank payout is always in fiat; remember that so switching back to a wallet does not turn it into crypto.
    const u1 = unitOf(next);
    if (u1.bank) next.amount_unit = 'fiat';
    let hint = '';
    if (key === 'kind' && before.kind !== 'payment' && value === 'payment' && before.amount) {
      // V04: leaving Sell crypto for an invoice payment: the previous volume is not an invoice amount.
      next.amount = '';
      hint = 'The request type changed to an invoice payment. Enter the invoice amount again.';
    } else if (before.amount && (u0.unit !== u1.unit || u0.code !== u1.code)) {
      // V03 / V04: the amount was typed in another unit; never reinterpret the same number.
      next.amount = '';
      hint = 'The amount was in ' + u0.code + '. Enter it again in ' + u1.code + (u1.unit === 'asset' ? '' : '') + '.';
    }
    if (['kind', 'asset', 'fiat', 'amount_unit', 'beneficiary'].includes(key)) setUnitHint(hint);
    if (key === 'amount') setUnitHint('');
    setForm(next);
    setFieldErrors((prev) => {
      const out = { ...prev };
      if (key === 'amount' || hint) out.amount = key === 'amount' ? amountError(value, next) : '';
      if (key === 'beneficiary' || reset) out.beneficiary = '';
      return out;
    });
  };
  const amountError = (raw, f) => {
    const amount = parseDecimal(raw);
    if (!Number.isFinite(amount) || !(amount > 0)) return 'Enter an amount greater than zero (use digits, with a dot or comma for decimals).';
    const u = unitOf(f);
    const maxDec = u.unit === 'asset' ? (ASSET_DECIMALS[f.asset] ?? 8) : 8;
    if (decimalPlaces(amount) > maxDec) return 'Use at most ' + maxDec + ' decimal place' + (maxDec === 1 ? '' : 's') + ' for ' + u.code + '.';
    return '';
  };
  const kind = REQUEST_KINDS[form.kind];
  // V47: the invoice was attached for another recipient and the client has not confirmed the new one.
  const recipientChanged = Boolean(form.kind === 'payment' && invoice && invoiceFor && form.beneficiary && invoiceFor !== form.beneficiary);
  const recipientBlocked = recipientChanged && recipientAck !== invoice.path + '|' + form.beneficiary;
  const usesWallet = (b) => b.kind === 'wallet';
  const options = beneficiaries.filter((b) => b.status === 'approved' && kind.kinds.includes(b.kind)
    && (!usesWallet(b) || walletMatchesAsset(form.asset, b.network)));
  const hiddenWallets = beneficiaries.filter((b) => b.status === 'approved' && kind.kinds.includes(b.kind)
    && usesWallet(b) && !walletMatchesAsset(form.asset, b.network)).length;
  const selected = options.find((b) => b.id === form.beneficiary);
  // Draft of this tab survives a page reload (sessionStorage); cleared after sending or closing the form.
  const draftKey = `c2b_request_draft_${company.id}`;
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const d = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
      if (d?.form) {
        setForm({ ...EMPTY_REQUEST, ...d.form });
        if (d.invoice?.path) setInvoice(d.invoice);
        if (d.invoiceFor) setInvoiceFor(d.invoiceFor);
        setDraftRestored(true);
      }
    } catch { /* ignore */ }
  }, []);
  const [draftRestored, setDraftRestored] = useState(false);
  const skipSave = useRef(true);
  useEffect(() => {
    if (skipSave.current) { skipSave.current = false; return; }
    try {
      const empty = !form.amount && !form.note && !form.beneficiary && !invoice && !form.invoice_number;
      if (empty) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey, JSON.stringify({ form, invoice, invoiceFor }));
    } catch { /* ignore */ }
  }, [form, invoice, draftKey]);
  const clearDraft = () => { try { sessionStorage.removeItem(draftKey); } catch { /* ignore */ } };
  // Duplicate invoice hint: same file name or same invoice number already used by this company.
  const previous = useLoad(async () => must(await supabase.from('c2b_requests').select('ref,status,invoice_name,invoice_number,invoice_date').eq('kind', 'payment').not('invoice_path', 'is', null).order('created_at', { ascending: false }).limit(500)), []);
  const typedNumber = form.invoice_number.trim().toLowerCase();
  const readNumber = !typedNumber && ocr?.invoiceNumber ? String(ocr.invoiceNumber).trim().toLowerCase() : '';
  const dupNumber = typedNumber || readNumber;
  const duplicate = form.kind === 'payment' && invoice ? (previous.data ?? []).find((x) => x.status !== 'cancelled' && x.status !== 'rejected'
    && ((dupNumber && x.invoice_number && x.invoice_number.trim().toLowerCase() === dupNumber)
      || (!dupNumber && x.invoice_name && x.invoice_name === invoice.name))) : null;
  const duplicateByNumber = Boolean(duplicate && dupNumber && duplicate.invoice_number && duplicate.invoice_number.trim().toLowerCase() === dupNumber);
  const bankPayout = form.kind === 'payment' && selected?.kind === 'iban';
  // V65: the reader found no total in the current file and the client has not entered an amount yet.
  const missingTotal = Boolean(form.kind === 'payment' && invoice && ocr && !ocr.amount && !form.amount.trim());
  const ocrOn = useFeatureFlag('invoice_ocr');
  const applyOcr = (x, match) => setForm((f) => {
    const next = {
      ...f,
      // The suggestion belongs to the attached file: a value the reader did not find is cleared, not kept from a previous invoice.
      amount: x.amount ? String(x.amount) : '',
      amount_unit: x.amount ? 'fiat' : f.amount_unit,
      fiat: x.currency && FIAT.includes(x.currency) ? x.currency : f.fiat,
      invoice_number: x.invoiceNumber || '',
      invoice_date: x.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(x.invoiceDate) ? x.invoiceDate : '',
      beneficiary: match ? match.id : f.beneficiary,
    };
    // V49: the invoice has no single total (missing or ambiguous): keep the amount, currency and unit typed by the client.
    if (!x.amount) {
      next.amount = f.amount;
      next.amount_unit = f.amount_unit;
      next.fiat = f.fiat;
    } else if (f.amount.trim()) {
      const same = parseDecimal(f.amount) === Number(x.amount) && (!x.currency || x.currency === f.fiat);
      if (!same && !window.confirm('Replace the amount you entered (' + f.amount + ' ' + (f.amount_unit === 'asset' ? f.asset : f.fiat) + ') with ' + x.amount + (x.currency ? ' ' + x.currency : '') + ' from the invoice?')) {
        next.amount = f.amount;
        next.amount_unit = f.amount_unit;
        next.fiat = f.fiat;
      }
    }
    return next;
  });
  const applyAndRemember = (x, match) => { applyOcr(x, match); setInvoiceFor(match ? match.id : form.beneficiary || ''); };
  const replaceInvoice = (next) => {
    // A different file: values read from or typed for the previous file no longer apply.
    if (invoice && next?.path !== invoice.path) setForm((f) => ({ ...f, amount: '', invoice_number: '', invoice_date: '' }));
    setInvoice(next);
    setInvoiceFor(form.beneficiary || '');
    setOcr(null);
    setRecipientAck('');
  };
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    // V47 / V48: never send while the invoice is being replaced or the changed recipient is not confirmed.
    if (invoiceBusy) return setError('Wait until the invoice upload has finished.');
    if (recipientBlocked) return setError('The recipient was changed after this invoice was attached. Confirm that the invoice belongs to the recipient selected now, or attach the invoice again.');
    const amount = parseDecimal(form.amount);
    const errs = {};
    const aErr = amountError(form.amount, form);
    if (aErr) errs.amount = aErr;
    if (!form.beneficiary) errs.beneficiary = 'Choose the ' + kind.destination.toLowerCase() + '.';
    else if (selected?.kind === 'wallet' && !walletMatchesAsset(form.asset, selected.network)) errs.beneficiary = 'The selected wallet is on ' + selected.network + ', which cannot receive ' + form.asset + '. Choose another wallet.';
    setFieldErrors(errs);
    const firstBad = ['amount', 'beneficiary'].find((k) => errs[k]);
    if (firstBad) {
      const el = formRef.current?.querySelector('#' + firstBad);
      el?.focus();
      el?.scrollIntoView?.({ block: 'center' });
      return;
    }
    if (form.kind === 'payment' && !invoice) return setError('Attach the invoice.');
    setPending(true);
    const { error: err } = await supabase.rpc('c2b_create_request', {
      p_kind: form.kind, p_asset: form.asset, p_fiat: form.fiat, p_amount: amount, p_amount_unit: bankPayout ? 'fiat' : form.amount_unit, p_beneficiary: form.beneficiary, p_note: form.note,
      p_invoice_path: form.kind === 'payment' ? invoice.path : null, p_invoice_name: form.kind === 'payment' ? invoice.name : null,
      p_invoice_number: form.kind === 'payment' ? form.invoice_number : '', p_invoice_date: form.kind === 'payment' && form.invoice_date ? form.invoice_date : null,
    });
    setPending(false);
    if (err) return setError(requestErrorText(err, form));
    clearDraft();
    kickNotify();
    onCreated();
  };
  return (
    <Card title="New request" action={<Button size="sm" variant="ghost" onClick={() => { clearDraft(); onClose(); }}>Close</Button>}>
        {draftRestored ? <Notice tone="muted">Your draft from this browser tab was restored.{invoice ? ` Attached invoice: ${invoice.name}.` : ''}</Notice> : null}
      <form ref={formRef} className="space-y-4" noValidate onSubmit={submit}>
        <FormError message={error} />
        {uploadError ? (
          <div role="alert" data-testid="invoice-upload-error" className="fixed left-3 right-3 z-50 flex items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-card px-3 py-2 text-sm text-destructive shadow-lg" style={{ bottom: viewportBottom + 12 }}>
            <span>{uploadError} The previous invoice is still attached.</span>
            <button type="button" className="shrink-0 underline" onClick={() => setUploadError('')}>Dismiss</button>
          </div>
        ) : null}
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
            <Field id="amount" label="Amount" error={fieldErrors.amount}>
              <TextInput id="amount" inputMode="decimal" error={fieldErrors.amount} value={form.amount} onChange={set('amount')} aria-describedby={[fieldErrors.amount ? 'amount-error' : '', missingTotal ? 'amount-missing-total' : '', unitHint ? 'amount-unit-hint' : ''].filter(Boolean).join(' ') || undefined} />
              {unitHint ? <p id="amount-unit-hint" className="text-xs text-amber-600" role="status" data-testid="amount-unit-hint">{unitHint}</p> : null}
              {missingTotal ? <p id="amount-missing-total" className="text-xs text-amber-600" role="status" data-testid="amount-missing-total">No total was found in the invoice. Enter the amount to pay manually.</p> : null}
            </Field>
            <Field id="amount_unit" label="In">
              <SelectInput id="amount_unit" value={bankPayout ? 'fiat' : form.amount_unit} disabled={bankPayout} onChange={set('amount_unit')}>
                <option value="fiat">{form.fiat}</option><option value="asset">{form.asset}</option>
              </SelectInput>
            </Field>
          </div>
          <Field id="beneficiary" label={kind.destination} hint={options.length ? kind.destinationHint : undefined} error={fieldErrors.beneficiary}>
            <SelectInput id="beneficiary" error={fieldErrors.beneficiary} value={form.beneficiary} onChange={set('beneficiary')}
              aria-describedby={[fieldErrors.beneficiary ? 'beneficiary-error' : '', walletReset ? 'beneficiary-reset' : '', selected ? 'beneficiary-selected' : ''].filter(Boolean).join(' ') || undefined}>
              <option value="">{options.length ? 'Select…' : 'Nothing approved yet'}</option>
              {options.map((b) => <option key={b.id} value={b.id}>{b.label} · {b.kind === 'iban' ? b.iban : `${b.network} · ${b.address}`}{b.kind === 'iban' ? (b.is_own ? ' · own account' : ' · supplier / third party') : ''}</option>)}
            </SelectInput>
            {selected ? (
              <p id="beneficiary-selected" className="mt-1 break-all text-xs text-muted-foreground" data-testid="beneficiary-selected">
                {selected.kind === 'iban' ? <>Selected: {selected.label} · <span className="font-mono">{selected.iban}</span>{selected.holder_name ? ` · ${selected.holder_name}` : ''}</>
                  : <>Selected: {selected.label} · {selected.network} · <span className="font-mono">{selected.address}</span></>}
              </p>
            ) : null}
            {walletReset && !form.beneficiary ? (
              <p id="beneficiary-reset" role="status" className="mt-1 text-xs text-amber-600" data-testid="beneficiary-reset">
                “{walletReset.label}” ({walletReset.network}) was cleared because that network cannot receive {form.asset}. Choose a wallet that can.
              </p>
            ) : null}
            {hiddenWallets && !walletReset ? <p className="mt-1 text-xs text-muted-foreground">{hiddenWallets} approved wallet{hiddenWallets > 1 ? 's are' : ' is'} on a network that does not carry {form.asset} and {hiddenWallets > 1 ? 'are' : 'is'} not shown.</p> : null}
            {form.kind === 'sell' && selected && !selected.is_own ? <p className="mt-1 text-xs text-amber-600" data-testid="third-party-payout">This account belongs to a supplier or another company, not to your company. Check that the payout should go there.</p> : null}
            {selected?.kind === 'wallet' && !walletMatchesAsset(form.asset, selected.network) ? <p className="mt-1 text-xs text-destructive">This wallet is on {selected.network} and cannot receive {form.asset}.</p> : null}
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
                <InvoicePicker company={company} value={invoice} onChange={replaceInvoice} ocrOn={ocrOn} onBusy={setInvoiceBusy} onError={setUploadError} />
                {ocrOn && invoice && !invoiceBusy ? <InvoiceOcrSuggestion key={invoice.path} invoice={invoice} beneficiaries={beneficiaries} onApply={applyAndRemember} onRead={setOcr} /> : null}
                {invoiceBusy ? <p className="mt-1 text-xs text-muted-foreground" role="status">Uploading the invoice… Request a quote is unavailable until it finishes.</p> : null}
              </div>
              {recipientChanged ? (
                <div className="sm:col-span-2"><Notice tone="amber">
                  <span data-testid="invoice-recipient-changed">The recipient was changed after this invoice was attached. Check that {invoice.name} belongs to the recipient selected now.</span>
                  {recipientBlocked ? (
                    <div className="mt-2"><Button type="button" size="sm" variant="outline" data-testid="invoice-recipient-confirm" onClick={() => setRecipientAck(invoice.path + '|' + form.beneficiary)}>I checked: this invoice belongs to the selected recipient</Button></div>
                  ) : <p className="mt-1 text-xs" data-testid="invoice-recipient-confirmed">Confirmed for the recipient selected now.</p>}
                </Notice></div>
              ) : null}
              {duplicate ? (
                <div className="sm:col-span-2"><Notice tone="amber"><span data-testid="invoice-duplicate">Possible duplicate: request {duplicate.ref} already uses {duplicateByNumber ? `invoice number ${duplicate.invoice_number}` : 'a file with this name'}. Check before sending.</span></Notice></div>
              ) : null}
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
        <Button type="submit" disabled={pending || invoiceBusy || recipientBlocked}>{pending ? 'Sending…' : 'Request a quote'}</Button>
        {recipientBlocked ? <p className="text-xs text-amber-600">Confirm the recipient of the attached invoice before requesting a quote.</p> : null}
      </form>
    </Card>
  );
}

const REQUESTS_CHANNEL = 'c2b-requests';
const CANCEL_KEY = 'c2b-request-cancelled';

/** Tell other tabs of this browser that a request was cancelled, so they stop offering its quote at once (QA V51). */
export function announceCancelled(id) {
  if (!id) return;
  try { if (typeof BroadcastChannel !== 'undefined') { const ch = new BroadcastChannel(REQUESTS_CHANNEL); ch.postMessage({ type: 'cancelled', id }); ch.close(); } } catch { /* ignore */ }
  try { localStorage.setItem(CANCEL_KEY, JSON.stringify({ id, at: Date.now() })); } catch { /* ignore */ }
}

/** Calls handler(id) when another tab reports a cancelled request. */
function useCancelledElsewhere(handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    let ch = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        ch = new BroadcastChannel(REQUESTS_CHANNEL);
        ch.onmessage = (e) => { if (e.data?.type === 'cancelled' && e.data.id) ref.current(e.data.id); };
      }
    } catch { ch = null; }
    const onStorage = (e) => {
      if (e.key !== CANCEL_KEY || !e.newValue) return;
      try { const v = JSON.parse(e.newValue); if (v?.id) ref.current(v.id); } catch { /* ignore */ }
    };
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener('storage', onStorage); try { ch?.close(); } catch { /* ignore */ } };
  }, []);
}

/**
 * Re-render every few seconds, when the tab becomes visible and exactly at each deadline (e.g. quote_valid_until),
 * so countdowns and expiry stay current (QA V52).
 */
export function useNow(ms = 5000, deadlines = []) {
  const [now, setNow] = useState(() => Date.now());
  const deadlineKey = deadlines.filter(Boolean).map((d) => new Date(d).getTime()).filter((t) => Number.isFinite(t)).sort((a, b) => a - b).join(',');
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const t = setInterval(tick, ms);
    const timers = deadlineKey.split(',').filter(Boolean).map(Number)
      .map((at) => at - Date.now())
      .filter((delay) => delay >= 0 && delay < 2 ** 31 - 1)
      .map((delay) => setTimeout(tick, delay + 15));
    const onVis = () => tick();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => { clearInterval(t); timers.forEach(clearTimeout); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis); };
  }, [ms, deadlineKey]);
  return now;
}

function QuoteCard({ r, onDone, trade, roleKnown = true, cancelledElsewhere = false }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const now = useNow(5000, [r.quote_valid_until]);
  // Expired from the moment of quote_valid_until (same rule as the request card and History).
  const expired = Boolean(r.quote_valid_until) && new Date(r.quote_valid_until).getTime() <= now;
  const act = async (fn, text) => {
    if (!window.confirm(text)) return;
    setPending(true);
    if (fn === 'c2b_accept_quote') {
      // Another tab may have cancelled or declined the quote: check the current state before accepting.
      const { data: cur } = await supabase.from('c2b_requests').select('status,quote_valid_until').eq('id', r.id).maybeSingle();
      if (cur && cur.status !== 'quoted') {
        setPending(false);
        onDone();
        return setError(`This quote can no longer be accepted (current status: ${REQUEST_STATUS[cur.status]?.label ?? cur.status}).`);
      }
      // The confirmation dialog may have stayed open past the end of the quote (QA V52).
      const until = cur?.quote_valid_until ?? r.quote_valid_until;
      if (until && new Date(until).getTime() <= Date.now()) {
        setPending(false);
        onDone();
        return setError('This quote has expired. We will send a new quote.');
      }
    }
    const { error: err } = await supabase.rpc(fn, { p_request: r.id });
    setPending(false);
    if (err) return setError(errorText(err));
    kickNotify();
    if (fn === 'c2b_cancel_request') announceCancelled(r.id);
    onDone();
  };
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">Quote for {r.ref} · {REQUEST_KINDS[r.kind].label}</p>
          <p className="text-xs text-muted-foreground">{pairLabel(r)} · {expired ? 'expired' : `valid until ${formatDate(r.quote_valid_until)}`}</p>
        </div>
        <Badge meta={cancelledElsewhere ? REQUEST_STATUS.cancelled : expired ? { label: 'Expired', tone: 'muted' } : REQUEST_STATUS.quoted} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted-foreground">Price per {r.asset}</dt><dd data-testid="quote-price">{priceFmt(exactValue(r, 'quote_price'))} {r.fiat}</dd></div>
        {quoteLines(r, { asset: exactValue(r, 'quote_asset_amount'), fiat: exactValue(r, 'quote_fiat_amount'), fee: exactValue(r, 'quote_fee_amount'), total: exactValue(r, 'quote_total_fiat') }).map(([label, value, strong]) => (
          <div key={label}><dt className="text-xs text-muted-foreground">{label}{label === 'Fee' ? ` (${Number(r.quote_fee_pct)}%)` : ''}</dt><dd className={strong ? 'font-semibold' : ''}>{value}</dd></div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">To: {r.beneficiary} · <span className="break-all">{r.destination}</span>. Spread of {Number(r.quote_spread_pct)}% is included in the price.</p>
      <div className="mt-3"><FormError message={error} /></div>
      {cancelledElsewhere ? <p className="mt-4 text-sm text-muted-foreground" role="status" data-testid="quote-cancelled-elsewhere">Cancelled in another tab. Checking the status…</p> : !roleKnown ? null : !trade ? <p className="mt-4 text-sm text-muted-foreground">A company admin or trader can accept or decline the quote.</p> : (
      <div className="mt-4 flex flex-wrap gap-2">
        {!expired ? <Button disabled={pending} onClick={() => act('c2b_accept_quote', `Accept the quote for ${r.ref}: ${money(r.quote_total_fiat, r.fiat)}?`)}>Accept quote</Button> : <p className="text-sm text-muted-foreground" data-testid="quote-expired">This quote has expired. We will send a new quote.</p>}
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
  const roleKnown = !c.loading && Boolean(c.data);
  const trade = roleKnown && canDo(c.data?.role, 'trade');
  // Keep the list current when the same company acts in another tab or the quote expires.
  const reloadRef = useRef(r.reload);
  reloadRef.current = r.reload;
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') reloadRef.current(); };
    const t = setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh); };
  }, []);
  // V51: requests cancelled in another tab are blocked here at once, until the reload confirms the status.
  const [cancelledIds, setCancelledIds] = useState(() => new Set());
  useCancelledElsewhere((id) => { setCancelledIds((prev) => new Set(prev).add(id)); reloadRef.current(); });
  // V52: History and the list re-evaluate expiry exactly at quote_valid_until.
  const now = useNow(5000, (r.data ?? []).filter((x) => x.status === 'quoted').map((x) => x.quote_valid_until));
  // V70: announce status changes of requests once, compared with the previous successful load; the first load is silent.
  const seenStatuses = useRef(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  useEffect(() => {
    if (!r.data || r.error) return;
    const label = (x) => (quoteExpired(x, Date.now()) ? 'Expired' : REQUEST_STATUS[x.status]?.label ?? x.status);
    const current = new Map(r.data.map((x) => [x.id, label(x)]));
    const prev = seenStatuses.current;
    seenStatuses.current = current;
    if (!prev) return;
    const changes = r.data.filter((x) => prev.has(x.id) && prev.get(x.id) !== current.get(x.id))
      .map((x) => `${x.ref} is now ${current.get(x.id)}`);
    if (changes.length) setStatusAnnouncement(changes.join('. ') + '.');
  }, [r.data, r.error, now]);
  const quotes = (r.data ?? []).filter((x) => x.status === 'quoted');
  const others = (r.data ?? []).filter((x) => x.status !== 'quoted');
  const cancel = async (req) => {
    if (!window.confirm(`Cancel request ${req.ref}?`)) return;
    const { error: err } = await supabase.rpc('c2b_cancel_request', { p_request: req.id });
    if (!err) announceCancelled(req.id);
    r.reload();
  };
  // V64: the new request form opens only for an approved company and a role that may trade.
  const wantsNew = open;
  const canCreate = approved && trade;
  return (
    <>
      <PageHeading
        title="Requests"
        subtitle="Request a quote, accept it, and our team executes the transfer."
        action={approved && trade && !open ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New request</Button> : null}
      />
      {!c.loading ? <NotApproved company={company} /> : null}
      {wantsNew && canCreate ? <NewRequest company={company} beneficiaries={ben.data ?? []} onClose={() => setOpen(false)} onCreated={() => { setOpen(false); r.reload(); }} /> : null}
      {wantsNew && approved && roleKnown && !trade ? (
        <Notice tone="muted"><span data-testid="viewer-new-request">Your role is Viewer: you can read requests and history, but cannot request a quote. A company admin or trader can send requests.</span></Notice>
      ) : null}
      {quotes.map((q) => <QuoteCard key={q.id} r={q} trade={trade} roleKnown={roleKnown} cancelledElsewhere={cancelledIds.has(q.id)} onDone={r.reload} />)}
      {approved ? <RatesCard /> : null}
      <p className="sr-only" role="status" aria-live="polite" data-testid="requests-status-live">{statusAnnouncement}</p>
      <Card title="Latest requests" action={<Button asChild size="sm" variant="ghost"><Link to="/app/history">Full history</Link></Button>}>
        {r.error && !r.data ? (
          <div className="space-y-2" data-testid="latest-requests-error">
            <FormError message={`Could not load the latest requests. ${errorText(r.error)}`} />
            <Button size="sm" variant="outline" onClick={() => r.reload()} disabled={r.loading}>{r.loading ? 'Retrying…' : 'Try again'}</Button>
          </div>
        ) : r.loading && !r.data ? <Loading /> : !others.length ? <p className="text-sm text-muted-foreground">No requests yet.</p> : (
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
                  {x.quote_total_fiat && ['accepted', 'awaiting_confirmation', 'executed'].includes(x.status) ? <p>Total {money(x.quote_total_fiat, x.fiat)} · {cryptoExact(x, 'quote_asset_amount', x.asset)}</p> : null}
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

export function HistoryTable({ rows, showCompany, linkRequests = false, linkQuery = '' }) {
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
              <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                {linkRequests ? <Link className="text-electric hover:underline" to={`/app/requests/${r.id}${linkQuery}`} data-testid="history-ref">{r.ref}</Link> : r.ref}
                {r.kind === 'sell' && (r.beneficiary || r.destination) ? (
                  <span className="mt-0.5 block font-sans text-[11px] text-muted-foreground" data-testid="history-payout">
                    {r.beneficiary || 'Payout account'}{accountTail(r.destination) ? ` · account ····${accountTail(r.destination)}` : ''}
                  </span>
                ) : null}
              </td>
              {showCompany ? <td className="px-3 py-2 text-xs">{r.c2b_companies?.legal_name}</td> : null}
              <td className="px-3 py-2">{REQUEST_KINDS[r.kind].label}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right">{hasAmount(exactValue(r, 'quote_asset_amount')) ? cryptoExact(r, 'quote_asset_amount', r.asset) : r.amount_unit === 'asset' ? cryptoExact(r, 'amount', r.asset) : '—'}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right">{r.quote_total_fiat ? money(r.quote_total_fiat, r.fiat) : r.amount_unit === 'fiat' ? fiatAmount(r.amount, r.fiat) : '—'}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right" data-testid="history-fee">{feeText(r, r.fiat)}</td>
              <td className="px-3 py-2"><Badge meta={quoteExpired(r) ? { label: 'Expired', tone: 'muted' } : REQUEST_STATUS[r.status]} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const localTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time'; } catch { return 'local time'; } };
/** Local-day boundaries (the dates shown in the table are local time, so the filter uses local days too). */
const dayStart = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd, 0, 0, 0, 0).toISOString(); };
const dayEnd = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd, 23, 59, 59, 999).toISOString(); };
export const quoteExpired = (r, now = Date.now()) => r.status === 'quoted' && r.quote_valid_until && new Date(r.quote_valid_until).getTime() <= now;

const HISTORY_FILTER_KEY = 'c2b-history-filter';
const FILTER_KEYS = ['status', 'from', 'to'];

/** Saved client History filter of this tab (QA V11). */
function readSavedFilter() {
  try { return JSON.parse(sessionStorage.getItem(HISTORY_FILTER_KEY) || 'null') || null; } catch { return null; }
}

export function useHistoryFilter({ syncUrl = false, persist = false } = {}) {
  const params = syncUrl ? new URLSearchParams(window.location.search) : new URLSearchParams();
  // Explicit URL parameters win; otherwise the menu link (/app/history without query) restores the saved filter.
  const explicit = FILTER_KEYS.some((k) => params.has(k));
  const saved = persist && !explicit ? readSavedFilter() : null;
  const initial = (k, def) => params.get(k) || (saved && saved[k]) || def;
  const [status, setStatus] = useState(initial('status', 'all'));
  const [from, setFrom] = useState(initial('from', ''));
  const [to, setTo] = useState(initial('to', ''));
  useEffect(() => {
    if (!persist) return;
    try { sessionStorage.setItem(HISTORY_FILTER_KEY, JSON.stringify({ status, from, to })); } catch { /* ignore */ }
  }, [status, from, to, persist]);
  useEffect(() => {
    if (!syncUrl) return;
    const u = new URL(window.location.href);
    const put = (k, v, def) => { if (v && v !== def) u.searchParams.set(k, v); else u.searchParams.delete(k); };
    put('status', status, 'all'); put('from', from, ''); put('to', to, '');
    window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
  }, [status, from, to, syncUrl]);
  const invalidRange = Boolean(from && to && from > to);
  const apply = (q) => {
    let x = q;
    const nowIso = new Date().toISOString();
    if (status === 'expired') x = x.eq('status', 'quoted').lt('quote_valid_until', nowIso);
    else if (status === 'quoted') x = x.eq('status', 'quoted').gte('quote_valid_until', nowIso);
    else if (status !== 'all') x = x.eq('status', status);
    if (from) x = x.gte('created_at', dayStart(from));
    if (to) x = x.lte('created_at', dayEnd(to));
    return x;
  };
  const controls = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <Field id="h-status" label="Status">
          <SelectInput id="h-status" className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">All</option>{Object.entries(REQUEST_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            <option value="expired">Expired quote</option>
          </SelectInput>
        </Field>
        <Field id="h-from" label="From (local date)"><TextInput id="h-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field id="h-to" label="To (local date)"><TextInput id="h-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <p className="text-xs text-muted-foreground">Dates are calendar days in your time zone ({localTz()}), the same time shown in the Date column.</p>
      {invalidRange ? <p className="text-xs text-destructive" role="alert" data-testid="history-range-error">The start date is after the end date. Swap the dates to see results.</p> : null}
    </div>
  );
  return { key: `${status}|${from}|${to}`, apply, controls, invalidRange, status, from, to };
}

/** Loads the rows for the current filter and remembers which filter the loaded rows belong to. */
export function useHistoryRows(filter, select, limit) {
  const [state, setState] = useState({ data: null, error: null, loading: true, key: null });
  const key = filter.key;
  const invalid = filter.invalidRange;
  useEffect(() => {
    let active = true;
    if (invalid) { setState({ data: [], error: null, loading: false, key }); return undefined; }
    setState((s) => ({ ...s, loading: true }));
    Promise.resolve()
      .then(async () => must(await filter.apply(supabase.from('c2b_requests').select(select).order('created_at', { ascending: false })).limit(limit)))
      .then(
        (data) => active && setState({ data, error: null, loading: false, key }),
        (error) => active && setState({ data: null, error, loading: false, key }),
      );
    return () => { active = false; };

  }, [key, invalid]);
  const fresh = state.key === key && !state.loading;
  return { ...state, fresh };
}

export function ClientHistory() {
  const filter = useHistoryFilter({ syncUrl: true, persist: true });
  const list = useHistoryRows(filter, exactSelect('*'), 1000);
  const canExport = list.fresh && !list.error && Boolean(list.data?.length);
  const tz = localTz();
  const period = historyPeriodColumns(filter.from, filter.to, tz, utcOffsetLabel(new Date()));
  const exportCsv = () => {
    if (!canExport) return;
    // V81: the client export records the selected local period and the browser time zone.
    downloadCsv(`cryp2bus-operations-${new Date().toISOString().slice(0, 10)}.csv`, [...CSV_HEADER, ...period.header],
      list.data.map((r) => [...csvRow(r), ...period.values]));
  };
  const linkParams = new URLSearchParams({ back: 'history' });
  if (filter.status && filter.status !== 'all') linkParams.set('status', filter.status);
  if (filter.from) linkParams.set('from', filter.from);
  if (filter.to) linkParams.set('to', filter.to);
  const loaded = list.fresh && !list.error && !filter.invalidRange;
  return (
    <>
      <PageHeading
        title="History"
        subtitle="All requests and executed operations of your company."
        action={<Button variant="outline" disabled={!canExport} onClick={exportCsv} data-testid="history-export"><Download className="h-4 w-4" />Export CSV</Button>}
      />
      <Card>
        <div className="mb-4">{filter.controls}</div>
        {loaded ? <p className="mb-2 text-xs text-muted-foreground" data-testid="history-count">{list.data.length} operation{list.data.length === 1 ? '' : 's'} for this filter{canExport ? '' : ' · nothing to export'}.</p> : null}
        {list.loading || !list.fresh ? (filter.invalidRange ? <HistoryTable rows={[]} /> : <Loading />) : list.error ? <FormError message={errorText(list.error)} /> : (
          <HistoryTable rows={list.data} linkRequests linkQuery={`?${linkParams.toString()}`} />
        )}
      </Card>
    </>
  );
}

/** Friendly text for database errors raised when a request is created. */
function requestErrorText(err, form) {
  const m = String(err?.message || err || '');
  if (/numeric field overflow|more than .* decimals|invalid input syntax for type numeric/i.test(m)) {
    return `The amount has too many decimal places for ${form.amount_unit === 'asset' ? form.asset : form.fiat}.`;
  }
  if (/violates check constraint .*amount/i.test(m)) return 'Enter an amount greater than zero.';
  return errorText(err);
}
