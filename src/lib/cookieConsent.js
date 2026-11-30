export const CONSENT_KEY = 'cryptobus_cookie_consent';
export const OPEN_CONSENT_EVENT = 'c2b:open-cookie-settings';

/** Earlier builds stored "true" for Accept. Treat that as accepted. */
export function readCookieConsent() {
  try {
    return localStorage.getItem(CONSENT_KEY);
  } catch {
    return null;
  }
}

export function hasAnalyticsConsent() {
  const value = readCookieConsent();
  return value === 'accepted' || value === 'true';
}

export function hasConsentChoice() {
  const value = readCookieConsent();
  return value === 'accepted' || value === 'true' || value === 'declined';
}

export function storeCookieConsent(choice) {
  try {
    localStorage.setItem(CONSENT_KEY, choice);
  } catch {
    // ignore
  }
}

/** Re-open the banner so a visitor can change or withdraw consent at any time. */
export function openCookieSettings() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_CONSENT_EVENT));
}

/** Remove first-party Meta cookies after consent is withdrawn. */
export function clearAdvertisingCookies() {
  if (typeof document === 'undefined') return;
  const host = window.location.hostname;
  const domains = ['', host, `.${host}`, `.${host.replace(/^www\./, '')}`];
  for (const name of ['_fbp', '_fbc']) {
    for (const d of domains) {
      document.cookie = `${name}=; Max-Age=0; path=/${d ? `; domain=${d}` : ''}`;
    }
  }
}
