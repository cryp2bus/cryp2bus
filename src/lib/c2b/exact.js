// Exact decimal formatting for values that arrive from the database as decimal strings (QA V53, V54, V55).
// PostgREST serialises numeric columns as JSON numbers, and JSON.parse turns them into doubles, which lose
// digits on large amounts (270270270.27027027 -> 270270270.2702703). Selecting the column with a ::text cast
// keeps every digit; these helpers format such strings without going through Number.

/** Columns of c2b_requests that must keep their exact decimal text. */
export const EXACT_REQUEST_COLUMNS = ['amount', 'quote_price', 'quote_rate', 'quote_asset_amount', 'quote_fiat_amount', 'quote_fee_amount', 'quote_total_fiat'];

/** Select list for c2b_requests that adds <column>_exact text copies next to the usual columns. */
export function exactSelect(base = '*') {
  return [base, ...EXACT_REQUEST_COLUMNS.map((c) => `${c}_exact:${c}::text`)].join(', ');
}

/** Prefer the exact text copy of a numeric column when the query returned one. */
export function exactValue(row, column) {
  if (!row) return null;
  const exact = row[`${column}_exact`];
  if (exact !== null && exact !== undefined && exact !== '') return exact;
  return row[column];
}

const DECIMAL_RE = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** Expand a decimal (string or number) into sign, integer digits and fraction digits, without floating point. */
function parts(value) {
  if (value === null || value === undefined || value === '') return null;
  const s = typeof value === 'string' ? value.trim() : String(value);
  const m = DECIMAL_RE.exec(s);
  if (!m) return null;
  let int = m[2];
  let frac = m[3] || '';
  const exp = m[4] ? Number(m[4]) : 0;
  if (exp > 0) {
    const take = Math.min(exp, frac.length);
    int += frac.slice(0, take) + '0'.repeat(exp - take);
    frac = frac.slice(take);
  } else if (exp < 0) {
    const shift = -exp;
    const padded = int.padStart(shift + 1, '0');
    frac = padded.slice(padded.length - shift) + frac;
    int = padded.slice(0, padded.length - shift);
  }
  int = int.replace(/^0+(?=\d)/, '');
  return { neg: m[1] === '-', int, frac };
}

function groupThousands(int) {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function isZero(p) {
  return /^0*$/.test(p.int) && /^0*$/.test(p.frac);
}

/**
 * Format a decimal exactly: thousands separated by commas, fraction cut (not rounded up beyond maxFrac only
 * when longer than maxFrac) and trailing zeros removed down to minFrac digits.
 */
export function formatDecimalExact(value, { minFrac = 0, maxFrac = 8 } = {}) {
  const p = parts(value);
  if (!p) return null;
  let frac = p.frac;
  let truncated = false;
  if (frac.length > maxFrac) {
    truncated = /[1-9]/.test(frac.slice(maxFrac));
    frac = frac.slice(0, maxFrac);
  }
  frac = frac.replace(/0+$/, '');
  while (frac.length < minFrac) frac += '0';
  const zeroShown = /^0*$/.test(p.int) && /^0*$/.test(frac);
  const sign = p.neg && !zeroShown ? '-' : '';
  return { text: `${sign}${groupThousands(p.int)}${frac ? `.${frac}` : ''}`, truncated, zeroShown, positive: !p.neg && !isZero(p), raw: p };
}

/** Full plain decimal text (no grouping), e.g. for CSV or exact tooltips. */
export function plainDecimal(value) {
  const p = parts(value);
  if (!p) return null;
  const frac = p.frac.replace(/0+$/, '');
  return `${p.neg && !isZero(p) ? '-' : ''}${p.int}${frac ? `.${frac}` : ''}`;
}

/** True when the value is present (including numeric zero and the string "0.00"). */
export function hasAmount(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string' && value.trim() === '') return false;
  return true;
}

/** Last characters of an account or wallet, spaces removed (QA V59). */
export function accountTail(destination, n = 4) {
  const s = String(destination ?? '').replace(/\s+/g, '');
  return s ? s.slice(-n) : '';
}

/** Local calendar period and time zone of the History filter, for the client CSV (QA V81). */
export function historyPeriodColumns(from, to, timeZone, offsetLabel) {
  const tz = [timeZone, offsetLabel].filter(Boolean).join(', ');
  return {
    header: ['Period from (local date)', 'Period to (local date)', 'Time zone'],
    values: [from || 'Any', to || 'Any', tz || 'local time'],
  };
}
