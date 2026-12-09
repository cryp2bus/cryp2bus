import { hasAnalyticsConsent } from '@/lib/cookieConsent';

const UTM_STORAGE_KEY = 'cryp2bus_utm';
// Campaign parameters of the link the visitor followed. Kept in sessionStorage for the rest of the visit
// (this browser tab) whether or not cookies were accepted, so a lead keeps its source after a reload or a
// navigation to the application form. No cookies, no cross-visit or cross-site identifiers.
const CAMPAIGN_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
// Advertising click identifiers stay consent-gated.
const CLICK_IDS = ['fbclid', 'gclid'];
const REFERRER_KEY = 'referrer_host';
const UTM_KEYS = [...CAMPAIGN_KEYS, ...CLICK_IDS];

let memory = {};

function pick(obj, keys) {
  return Object.fromEntries(Object.entries(obj).filter(([key, v]) => keys.includes(key) && v));
}

function readSession() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(UTM_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSession(params) {
  if (typeof window === 'undefined') return;
  // Only campaign parameters, the referring host, and (after consent) click IDs go to the device.
  const stored = pick(params, hasAnalyticsConsent() ? [...CAMPAIGN_KEYS, REFERRER_KEY, ...CLICK_IDS] : [...CAMPAIGN_KEYS, REFERRER_KEY]);
  try {
    if (Object.keys(stored).length) sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(stored));
    else sessionStorage.removeItem(UTM_STORAGE_KEY);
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

/** Host of the page that linked here, only when it is another site (e.g. "www.google.com"). */
function externalReferrerHost() {
  if (typeof document === 'undefined' || !document.referrer) return null;
  try {
    const url = new URL(document.referrer);
    if (!/^https?:$/.test(url.protocol) || url.hostname === window.location.hostname) return null;
    return url.hostname.toLowerCase().slice(0, 200);
  } catch {
    return null;
  }
}

export function captureUtms(search) {
  if (typeof window === 'undefined') return {};
  const fromUrl = fromSearch(search ?? window.location.search);
  const merged = { ...readSession(), ...memory, ...fromUrl };
  if (!merged[REFERRER_KEY]) {
    const host = externalReferrerHost();
    if (host) merged[REFERRER_KEY] = host;
  }
  memory = merged;
  writeSession(merged);
  return merged;
}

/** After consent, also keep the click IDs collected so far for the rest of the visit. */
export function persistUtmsAfterConsent() {
  writeSession({ ...readSession(), ...memory });
}

/** After the visitor rejects cookies: drop click IDs from memory and storage, keep campaign parameters. */
export function dropClickIdsAfterReject() {
  memory = pick(memory, [...CAMPAIGN_KEYS, REFERRER_KEY]);
  writeSession({ ...readSession(), ...memory });
}

/** Campaign data attached to a lead. Ad click IDs are included only after cookie consent. */
export function getUtms() {
  if (typeof window === 'undefined') return {};
  const all = captureUtms();
  if (hasAnalyticsConsent()) return all;
  return Object.fromEntries(Object.entries(all).filter(([key]) => !CLICK_IDS.includes(key)));
}

export function formatUtms(params = getUtms()) {
  return [...UTM_KEYS, REFERRER_KEY].filter((key) => params[key])
    .map((key) => `${key === REFERRER_KEY ? 'referrer' : key}=${params[key]}`)
    .join('&');
}

export function hasUtms(params = getUtms()) {
  return [...UTM_KEYS, REFERRER_KEY].some((key) => Boolean(params[key]));
}
