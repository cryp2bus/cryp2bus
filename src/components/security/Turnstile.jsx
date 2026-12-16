import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

// Cloudflare Turnstile widget. Rendered only when VITE_TURNSTILE_SITE_KEY is set (TEST uses a
// Cloudflare test sitekey). Without a sitekey the component renders nothing and reports ready,
// so PROD behaviour is unchanged until the key is configured.
export const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || '';
export const CAPTCHA_ENABLED = Boolean(TURNSTILE_SITE_KEY);

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptPromise = null;

function loadScript() {
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => { scriptPromise = null; reject(new Error('Turnstile failed to load')); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

const Turnstile = forwardRef(function Turnstile({ onToken, onExpired, action = 'form' }, ref) {
  const box = useRef(null);
  const widgetId = useRef(null);
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    reset() {
      if (window.turnstile && widgetId.current !== null) window.turnstile.reset(widgetId.current);
      onToken?.('');
    },
  }));

  useEffect(() => {
    if (!CAPTCHA_ENABLED) return undefined;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(box.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action,
          callback: (token) => onToken?.(token),
          'expired-callback': () => { onToken?.(''); onExpired?.(); },
          'error-callback': () => { onToken?.(''); setFailed(true); },
        });
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      if (window.turnstile && widgetId.current !== null) {
        try { window.turnstile.remove(widgetId.current); } catch { /* already gone */ }
      }
    };
  }, []);

  if (!CAPTCHA_ENABLED) return null;
  return (
    <div data-testid="turnstile" className="min-h-[65px]">
      <div ref={box} />
      {failed ? <p className="text-xs text-destructive" role="alert">The anti-bot check could not load. Disable blockers for this site and reload.</p> : null}
    </div>
  );
});

export default Turnstile;
