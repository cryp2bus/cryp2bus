// Locale-aware decimal parsing for user input: accepts both "," and "." as the decimal separator
// and common thousands grouping. Returns a finite number or NaN. Never returns a partial number.

/**
 * Parse a decimal typed by a user.
 *  "1234.56" "1234,56" "1 234,56" "1.234,56" "1,234.56" -> 1234.56
 *  "2,5" -> 2.5 ; "-1" -> -1 ; "abc" / "" / "1.2.3" -> NaN
 * A single separator is always the decimal separator ("1,234" = 1.234), so a typed amount is never
 * multiplied by 1000 by accident. Grouping is recognised only when both separators appear or the
 * same separator is repeated.
 */
export function parseDecimal(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? input : NaN;
  let s = String(input ?? '').trim().replace(/[\s\u00a0\u202f']/g, '');
  if (!s) return NaN;
  let sign = 1;
  if (s[0] === '-' || s[0] === '\u2212') { sign = -1; s = s.slice(1); }
  else if (s[0] === '+') s = s.slice(1);
  if (!/^\d+(?:[.,]\d+)*$|^[.,]\d+$/.test(s)) return NaN;
  const commas = (s.match(/,/g) || []).length;
  const dots = (s.match(/\./g) || []).length;
  let norm;
  if (commas && dots) {
    const dec = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
    const thou = dec === ',' ? '.' : ',';
    const [intPart, frac = ''] = splitLast(s, dec);
    if (intPart.includes(dec)) return NaN;
    if (!grouped(intPart, thou)) return NaN;
    norm = intPart.split(thou).join('') + '.' + frac;
  } else if (commas + dots === 0) {
    norm = s;
  } else {
    const sep = commas ? ',' : '.';
    const count = commas + dots;
    const [intPart, frac] = splitLast(s, sep);
    if (count > 1) {
      if (!grouped(s, sep)) return NaN;
      norm = s.split(sep).join('');
    } else {
      norm = (intPart || '0') + '.' + frac;
    }
  }
  if (norm.startsWith('.')) norm = '0' + norm;
  if (norm.endsWith('.')) norm = norm.slice(0, -1);
  if (!/^\d+(?:\.\d+)?$/.test(norm)) return NaN;
  return sign * Number(norm);
}

function splitLast(s, sep) {
  const i = s.lastIndexOf(sep);
  return [s.slice(0, i), s.slice(i + 1)];
}

function grouped(intPart, sep) {
  const parts = intPart.split(sep);
  if (parts.length < 2) return false;
  if (!/^\d{1,3}$/.test(parts[0]) || /^0/.test(parts[0])) return false;
  return parts.slice(1).every((p) => /^\d{3}$/.test(p));
}

/** Number of decimal places in the parsed value of a user string (after normalising separators). */
export function decimalPlaces(n) {
  if (!Number.isFinite(n)) return 0;
  const s = String(n);
  if (s.includes('e')) {
    const [m, e] = s.split('e');
    const frac = (m.split('.')[1] || '').length;
    return Math.max(0, frac - Number(e));
  }
  return (s.split('.')[1] || '').length;
}

/** Decimal-safe rounding half away from zero (same as PostgreSQL round(numeric, d)). */
export function roundHalfUp(n, d) {
  if (!Number.isFinite(n)) return n;
  const sign = n < 0 ? -1 : 1;
  const s = Math.abs(n).toFixed(Math.min(20, d + 8));
  const [intPart, fracAll = ''] = s.split('.');
  const keep = fracAll.slice(0, d);
  const rest = fracAll.slice(d);
  let digits = (intPart + keep).split('').map(Number);
  if (rest.length && Number(rest[0]) >= 5) {
    let i = digits.length - 1;
    while (i >= 0) {
      if (digits[i] < 9) { digits[i] += 1; break; }
      digits[i] = 0; i -= 1;
    }
    if (i < 0) digits = [1, ...digits];
  }
  const str = digits.join('').padStart(d + 1, '0');
  const res = d > 0 ? Number(str.slice(0, str.length - d) + '.' + str.slice(str.length - d)) : Number(str);
  return sign * res;
}

/** Which networks can carry an asset (desk requests and marketplace orders). "Other" stays allowed. */
export const ASSET_NETWORKS = {
  BTC: ['Bitcoin', 'Other'],
  ETH: ['Ethereum (ERC-20)', 'Other'],
  USDT: ['Ethereum (ERC-20)', 'Tron (TRC-20)', 'Polygon', 'Solana', 'Other'],
  USDC: ['Ethereum (ERC-20)', 'Tron (TRC-20)', 'Polygon', 'Solana', 'Other'],
};

export function networksFor(asset, all) {
  const list = ASSET_NETWORKS[String(asset || '').toUpperCase()];
  return list ? all.filter((n) => list.includes(n)) : all;
}

export function walletMatchesAsset(asset, network) {
  const list = ASSET_NETWORKS[String(asset || '').toUpperCase()];
  if (!list || !network) return true;
  return list.includes(network);
}

/** Max decimals of an amount: crypto uses its asset precision, fiat amounts allow cents. */
export const ASSET_DECIMALS = { BTC: 8, ETH: 8, USDT: 6, USDC: 6 };

/**
 * Classify an amount typed by a user without changing how parseDecimal reads it (QA V06, V12, V13, V15).
 * status: empty | ok | zero | negative | incomplete | multiple | invalid
 * ambiguous: a single comma followed by exactly three digits ("12,000") is read as a decimal comma.
 */
export function inspectAmount(input) {
  const raw = String(input ?? '');
  if (/[\t\r\n\v\f]/.test(raw.trim())) return { status: 'multiple', value: NaN, ambiguous: false };
  const trimmed = raw.trim();
  if (!trimmed) return { status: 'empty', value: NaN, ambiguous: false };
  if (/^[+-]?\d*[.,]$/.test(trimmed)) return { status: 'incomplete', value: NaN, ambiguous: false };
  const value = parseDecimal(trimmed);
  if (!Number.isFinite(value)) return { status: 'invalid', value: NaN, ambiguous: false };
  const ambiguous = /^\d{1,3},\d{3}$/.test(trimmed.replace(/^\+/, ''));
  if (value < 0) return { status: 'negative', value, ambiguous: false };
  if (value === 0) return { status: 'zero', value, ambiguous };
  return { status: 'ok', value, ambiguous };
}

/** Recognised amount without thousands grouping, for the "Recognized:" hint. */
export function recognizedText(value) {
  if (!Number.isFinite(value)) return '';
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 12 });
}

/** Step an amount by one cent, never below zero (QA V14). */
export function stepCents(value, direction) {
  const base = Number.isFinite(value) && value > 0 ? value : 0;
  const cents = Math.round(base * 100);
  const next = direction > 0 ? cents + 1 : Math.max(0, cents - 1);
  return (next / 100).toFixed(2);
}

/** Join a number and its currency with a non-breaking space so they wrap together (QA V42). */
export function nbspUnit(text) {
  return String(text ?? '').replace(/(\d)\s+(?=[A-Z]{3,4}\b)/g, '$1\u00a0');
}
