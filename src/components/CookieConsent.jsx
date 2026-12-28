import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  OPEN_CONSENT_EVENT,
  clearAdvertisingCookies,
  hasAnalyticsConsent,
  hasConsentChoice,
  storeCookieConsent,
} from '@/lib/cookieConsent';
import { trackMetaPageView } from '@/lib/metaPixel';
import { dropClickIdsAfterReject, persistUtmsAfterConsent } from '@/lib/utm';

const buttonStyle = {
  flex: '1 1 140px',
  padding: '0.6rem 1rem',
  fontSize: '0.875rem',
  fontWeight: 600,
  border: '1px solid #475569',
  borderRadius: '6px',
  background: '#1e293b',
  color: '#f8fafc',
  cursor: 'pointer',
};

export default function CookieConsent() {
  const [visible, setVisible] = useState(false);
  const { pathname } = useLocation();
  // The client cabinet uses only strictly necessary storage (sign-in session), so no banner there.
  const inCabinet = /^\/app(\/|$)/.test(pathname);

  useEffect(() => {
    if (!hasConsentChoice()) setVisible(true);
    const open = () => setVisible(true);
    window.addEventListener(OPEN_CONSENT_EVENT, open);
    return () => window.removeEventListener(OPEN_CONSENT_EVENT, open);
  }, []);

  const accept = () => {
    storeCookieConsent('accepted');
    setVisible(false);
    persistUtmsAfterConsent();
    trackMetaPageView();
  };

  const reject = () => {
    const hadConsent = hasAnalyticsConsent();
    storeCookieConsent('declined');
    setVisible(false);
    // Campaign (UTM) parameters stay for this visit; only advertising click IDs are dropped.
    dropClickIdsAfterReject();
    try {
      localStorage.removeItem('cryptobus_utm');
    } catch {
      // ignore
    }
    if (hadConsent) {
      const w = /** @type {any} */ (window);
      try {
        if (typeof w.fbq === 'function') w.fbq('consent', 'revoke');
      } catch {
        // ignore
      }
      clearAdvertisingCookies();
      // Reload so the already loaded pixel script is gone from the page.
      window.location.reload();
    }
  };

  const shown = visible && !inCabinet;
  const banner = useRef(null);
  useEffect(() => {
    const root = document.documentElement;
    const el = banner.current;
    if (!shown || !el) { root.style.setProperty('--c2b-cookie-h', '0px'); return undefined; }
    // V20: keep room under the footer so the risk warning and its link can be read while the banner is open.
    const set = () => root.style.setProperty('--c2b-cookie-h', `${el.offsetHeight}px`);
    set();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(set) : null;
    ro?.observe(el);
    window.addEventListener('resize', set);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', set);
      root.style.setProperty('--c2b-cookie-h', '0px');
    };
  }, [shown]);

  if (!shown) return null;

  return (
    <div
      ref={banner}
      role="dialog"
      aria-label="Cookie consent"
      aria-live="polite"
      style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 99999,
        padding: '1rem',
        maxHeight: '70dvh',
        overflowY: 'auto',
        background: '#0f172a',
        color: '#f8fafc',
        borderTop: '1px solid #1f2937',
        boxShadow: '0 -4px 24px rgba(0, 0, 0, 0.35)',
      }}
    >
      <div
        style={{
          maxWidth: '960px',
          margin: '0 auto',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
        <p style={{ flex: '1 1 320px', margin: 0, fontSize: '0.875rem', lineHeight: 1.5, color: '#cbd5e1' }}>
          We use only strictly necessary storage by default. With your consent we also load the Meta
          Pixel to measure our advertising and keep advertising click identifiers. Campaign (UTM) parameters
          of the link you followed are kept for this visit to see where an application came from. You can change
          your choice at any time via “Cookie settings” in the footer.{' '}
          <Link to="/legal/cookies" style={{ color: '#93c5fd' }}>
            Cookie Policy
          </Link>{' '}
          ·{' '}
          <Link to="/legal/privacy" style={{ color: '#93c5fd' }}>
            Privacy Notice
          </Link>
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', flex: '1 1 300px', maxWidth: '340px' }}>
          <button type="button" onClick={reject} style={buttonStyle}>
            Reject all
          </button>
          <button type="button" onClick={accept} style={buttonStyle}>
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}
