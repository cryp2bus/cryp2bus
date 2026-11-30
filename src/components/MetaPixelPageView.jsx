import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { trackMetaPageView } from '@/lib/metaPixel';

// PageView fires only after cookie consent. The first view is sent on load
// when consent was already stored, and again on each client-side route change.
// Cabinet routes are excluded.
export default function MetaPixelPageView() {
  const { pathname, search } = useLocation();

  useEffect(() => {
    // Never track inside the client cabinet or the demo (KYB data, account pages).
    if (/^\/(app|test)(\/|$)/.test(pathname)) return;
    trackMetaPageView();
  }, [pathname, search]);

  return null;
}
