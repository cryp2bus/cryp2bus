import { roundHalfUp } from './numbers.js';
import { exactValue, formatDecimalExact, hasAmount } from './exact.js';
export const COMPANY_STATUS = {
  none: { label: 'Not started', tone: 'muted', summary: 'Add the company profile to start onboarding.' },
  draft: { label: 'Onboarding', tone: 'amber', summary: 'Complete the company profile and upload the documents, then submit for review.' },
  submitted: { label: 'Under review', tone: 'blue', summary: 'Our compliance team is reviewing the application. We may ask for more information by email.' },
  approved: { label: 'Approved', tone: 'green', summary: 'The company is approved. You can send deal and payment requests.' },
  rejected: { label: 'Changes needed', tone: 'red', summary: 'The application needs changes. See the reviewer comment, update the details and submit again.' },
};

export const REQUEST_STATUS = {
  pending: { label: 'Waiting for quote', tone: 'amber' },
  quoted: { label: 'Quote ready', tone: 'blue' },
  accepted: { label: 'Accepted', tone: 'blue' },
  awaiting_confirmation: { label: 'Processing', tone: 'blue' },
  executed: { label: 'Executed', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

export const ADMIN_REQUEST_STATUS = {
  ...REQUEST_STATUS,
  pending: { label: 'To quote', tone: 'amber' },
  quoted: { label: 'Quoted', tone: 'muted' },
  accepted: { label: 'To execute', tone: 'amber' },
  awaiting_confirmation: { label: 'Needs 2nd admin', tone: 'blue' },
};

export const BENEFICIARY_STATUS = {
  pending: { label: 'In review', tone: 'amber' },
  approved: { label: 'Approved', tone: 'green' },
  rejected: { label: 'Not approved', tone: 'red' },
  archived: { label: 'Archived', tone: 'muted' },
};

export const REQUEST_KINDS = {
  buy: { label: 'Buy crypto', destination: 'Receiving wallet', destinationHint: 'Approved wallet that receives the crypto.', kinds: ['wallet'] },
  sell: { label: 'Sell crypto', destination: 'Payout bank account', destinationHint: 'Approved company account that receives the payout.', kinds: ['iban'] },
  payment: { label: 'Pay a supplier invoice', destination: 'Supplier wallet or bank account', destinationHint: 'Approved beneficiary named on the invoice.', kinds: ['wallet', 'iban'] },
};

export const ASSETS = ['USDT', 'USDC', 'BTC', 'ETH'];
export const FIAT = ['EUR', 'USD', 'CHF', 'GBP'];
export const NETWORKS = ['Ethereum (ERC-20)', 'Tron (TRC-20)', 'Bitcoin', 'Polygon', 'Solana', 'Other'];

export const KYB_DOCUMENTS = [
  { id: 'incorporation', label: 'Certificate of incorporation', hint: 'Or an equivalent official company extract.' },
  { id: 'articles', label: 'Articles of association', hint: 'Current constitutional documents.' },
  { id: 'address', label: 'Proof of registered address', hint: 'Issued within the last 3 months.' },
  { id: 'directors', label: 'Register of directors', hint: 'Official extract listing the directors.' },
  { id: 'ownership', label: 'UBO and ownership structure', hint: 'Chart or register of beneficial owners.' },
  { id: 'identity', label: 'Identity documents', hint: 'Passport or national ID for each director and beneficial owner.' },
  { id: 'funds', label: 'Source of funds', hint: 'Recent corporate bank statement or equivalent.' },
  { id: 'other', label: 'Other documents', hint: 'Optional. Anything else that supports the application.', optional: true },
];

export const REQUIRED_DOC_IDS = KYB_DOCUMENTS.filter((d) => !d.optional).map((d) => d.id);

export function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** UTC offset of the viewer's time zone at the given instant, e.g. "UTC+2", "UTC-3", "UTC+5:30". */
export function utcOffsetLabel(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const mins = -d.getTimezoneOffset();
  const sign = mins < 0 ? '-' : '+';
  const abs = Math.abs(mins);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

/** Local date and time with the explicit UTC offset of that instant (QA V58). */
export function formatDateTz(value) {
  if (!value) return '—';
  const base = formatDate(value);
  const tz = utcOffsetLabel(value);
  return tz ? `${base} ${tz}` : base;
}

export function formatAmount(request) {
  const unit = request.amount_unit === 'asset' ? request.asset : request.fiat;
  const n = Number(request.amount);
  return `${n.toLocaleString('en-GB', { maximumFractionDigits: 8 })} ${unit}`;
}

export function pairLabel(request) {
  if (request.kind === 'sell') return `${request.asset} → ${request.fiat}`;
  return `${request.fiat} → ${request.asset}`;
}

/** Mirrors public.c2b_quote_numbers in SQL (preview only; the database computes the real quote). */
export function quoteNumbers({ kind, amount, unit, rate, feePct, spreadPct }) {
  const f = feePct / 100;
  const s = spreadPct / 100;
  const r2 = (n) => roundHalfUp(n, 2);
  const r8 = (n) => roundHalfUp(n, 8);
  const price = kind === 'sell' || kind === 'payout' ? rate * (1 - s) : rate * (1 + s);
  if (!(price > 0) || !(amount > 0)) return null;
  if (kind === 'payout') {
    const fiat = r2(amount);
    const fee = r2(fiat * f);
    const total = r2(fiat + fee);
    return { price, asset: r8(total / price), fiat, fee, total };
  }
  if (unit === 'asset') {
    const fiat = r2(amount * price);
    const fee = r2(fiat * f);
    return { price, asset: amount, fiat, fee, total: kind === 'sell' ? r2(fiat - fee) : r2(fiat + fee) };
  }
  if (kind === 'sell') {
    const fiat = r2(amount);
    const fee = r2(fiat * f);
    return { price, asset: r8(amount / price), fiat, fee, total: r2(fiat - fee) };
  }
  const total = r2(amount);
  const fiat = r2(amount / (1 + f));
  return { price, asset: r8(fiat / price), fiat, fee: r2(total - fiat), total };
}

export function money(n, cur) {
  if (n === null || n === undefined) return '—';
  return `${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
}

/** Fiat amount that keeps small non-zero values visible (0.001 EUR is not shown as 0.00 EUR). */
export function fiatAmount(n, cur) {
  if (n === null || n === undefined) return '—';
  const v = Number(n);
  return `${v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 8 })} ${cur}`;
}

/** Price with enough digits to reproduce the calculated amounts (up to 10 decimals, the precision of quote_price). */
export function priceFmt(n) {
  if (!hasAmount(n)) return '—';
  const f = formatDecimalExact(n, { minFrac: 2, maxFrac: 10 });
  if (!f) return '—';
  // A positive price must never be displayed as zero, even if it has more than 10 decimals.
  if (f.zeroShown && f.positive) return String(n);
  // A shortened value is marked, so a rounded price is not mistaken for the exact one.
  return f.truncated ? `≈${f.text}` : f.text;
}

export function crypto8(n, asset) {
  if (!hasAmount(n)) return '—';
  const f = formatDecimalExact(n, { minFrac: 0, maxFrac: 8 });
  if (!f) return '—';
  return `${f.text} ${asset}`;
}

/** Crypto amount of a request row, using the exact decimal text when the query returned it (QA V54). */
export function cryptoExact(row, column, asset) {
  return crypto8(exactValue(row, column), asset);
}

/** Fee of a request row: 0 is shown as 0.00, only a missing fee is a dash (QA V55). */
export function feeText(row, cur) {
  const v = exactValue(row, 'quote_fee_amount');
  return hasAmount(v) ? money(v, cur) : '—';
}

export function beneficiaryLine(b) {
  if (!b) return '—';
  return b.kind === 'iban' ? `${b.label} · ${b.iban.replace(/(.{4})/g, '$1 ').trim()}` : `${b.label} · ${b.network} · ${b.address}`;
}

function csvCell(value) {
  let v = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`; // no formula injection in spreadsheets
  return /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function downloadCsv(filename, header, rows) {
  const text = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const CSV_HEADER = ['Reference', 'Created (UTC)', 'Type', 'Status', 'Crypto', 'Currency', 'Requested amount', 'Requested in', 'Base rate', 'Fee %', 'Spread %',
  'Client price', 'Crypto amount', 'Fiat amount', 'Fee', 'Total fiat', 'Beneficiary', 'Destination', 'Network', 'Invoice no.', 'Transaction reference', 'Executed (UTC)'];

export function csvRow(r, company) {
  // Exact decimal text when the query returned it (QA V54); a missing fee stays empty, a zero fee stays 0.
  const x = (c) => { const v = exactValue(r, c); return v === null || v === undefined ? '' : v; };
  return [r.ref, r.created_at, REQUEST_KINDS[r.kind]?.label ?? r.kind, r.status, r.asset, r.fiat, x('amount'), r.amount_unit === 'asset' ? r.asset : r.fiat,
    x('quote_rate'), r.quote_fee_pct, r.quote_spread_pct, x('quote_price'), x('quote_asset_amount'), x('quote_fiat_amount'), x('quote_fee_amount'), x('quote_total_fiat'),
    r.beneficiary, r.destination, r.network, r.invoice_number, r.tx_reference, r.confirmed_at, ...(company !== undefined ? [company] : [])];
}

/** buy | sell | payout (supplier paid to a bank account: client sends crypto, supplier gets the invoice amount). */
export function quoteMode(r) {
  return r.kind === 'payment' && !r.network ? 'payout' : r.kind === 'payment' ? 'buy' : r.kind;
}

export function quoteLines(r, q) {
  const mode = quoteMode(r);
  const asset = crypto8(q.asset, r.asset);
  if (mode === 'sell') return [['You send', asset], ['Fee', money(q.fee, r.fiat)], ['You receive', money(q.total, r.fiat), true]];
  if (mode === 'payout') return [['You send', asset], ['Supplier receives', money(q.fiat, r.fiat)], ['Fee', money(q.fee, r.fiat)], ['Total cost', money(q.total, r.fiat), true]];
  return [[r.kind === 'payment' ? 'Supplier receives' : 'You receive', asset], ['Fee', money(q.fee, r.fiat)], ['You pay', money(q.total, r.fiat), true]];
}

export const adminLabel = (label) => ({ 'You send': 'client sends', 'You receive': 'client receives', 'You pay': 'client pays' }[label] || label);

export const ROLES = {
  admin: { label: 'Admin', hint: 'Company profile, KYB, wallets and accounts, team; sends and accepts requests.' },
  trader: { label: 'Trader', hint: 'Sends requests, accepts quotes and writes to our team.' },
  viewer: { label: 'Viewer', hint: 'Read-only access to requests, history and the team.' },
};

/** manage = company profile, wallets, team, data export; trade = requests, quotes, messages, disputes. */
export function canDo(role, action) {
  if (action === 'manage') return role === 'admin';
  if (action === 'trade') return role === 'admin' || role === 'trader';
  return Boolean(role);
}

export const DISPUTE_STATUS = {
  open: { label: 'Dispute open', tone: 'amber' },
  resolution_proposed: { label: 'Decision pending', tone: 'blue' },
  resolved: { label: 'Dispute resolved', tone: 'green' },
  withdrawn: { label: 'Dispute withdrawn', tone: 'muted' },
};

export const DISPUTE_OUTCOME = {
  client_favour: 'In the client’s favour: we correct or refund the difference manually.',
  no_error: 'No error found: the deal was executed as quoted.',
};

export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
