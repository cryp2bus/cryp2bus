import { hasAnalyticsConsent } from '@/lib/cookieConsent';

const UTM_STORAGE_KEY = 'cryptobus_utm';
const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'fbclid',
  'gclid',
];

// Campaign parameters live in memory by default (no device storage without consent).
// After cookie consent they are also kept in sessionStorage for the rest of the visit.
let memory = {};

function readStored() {
  if (typeof window === 'undefined' || !hasAnalyticsConsent()) return {};
  try {
    const raw = sessionStorage.getItem(UTM_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStored(params) {
  if (typeof window === 'undefined' || !hasAnalyticsConsent()) return;
  try {
    sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(params));
  } catch {
    // ignore
  }
}

function fromSearch(search) {
  const query = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const next = {};
  for (const key of UTM_KEYS) {
    const value = query.get(key)?.trim();
    if (value) next[key] = value.slice(0, 200);
  }
  return next;
}

export function captureUtms(search) {
  if (typeof window === 'undefined') return {};
  const fromUrl = fromSearch(search ?? window.location.search);
  const merged = { ...readStored(), ...memory, ...fromUrl };
  memory = merged;
  if (Object.keys(fromUrl).length > 0) writeStored(merged);
  return merged;
}

export function persistUtmsAfterConsent() {
  writeStored(memory);
}

const CLICK_IDS = ['fbclid', 'gclid'];

/** Campaign data attached to a lead. Ad click IDs are included only after cookie consent. */
export function getUtms() {
  if (typeof window === 'undefined') return {};
  const all = captureUtms();
  if (hasAnalyticsConsent()) return all;
  return Object.fromEntries(Object.entries(all).filter(([key]) => !CLICK_IDS.includes(key)));
}

export function formatUtms(params = getUtms()) {
  return UTM_KEYS.filter((key) => params[key])
    .map((key) => `${key}=${params[key]}`)
    .join('&');
}

export function hasUtms(params = getUtms()) {
  return UTM_KEYS.some((key) => Boolean(params[key]));
}
