import { useEffect, useRef } from 'react';
import { IS_TEST_ENV } from '@/lib/c2bEnv';

/** Visible on TEST builds only: synthetic data, no real money, no real e-mails. */
export default function TestEnvBanner() {
  const ref = useRef(null);
  useEffect(() => {
    if (!IS_TEST_ENV) return undefined;
    const el = ref.current;
    const root = document.documentElement;
    // V19: sticky headers sit below the banner; publish its current height.
    const set = () => root.style.setProperty('--c2b-test-banner-h', `${el ? el.offsetHeight : 0}px`);
    set();
    const ro = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(set) : null;
    ro?.observe(el);
    window.addEventListener('resize', set);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', set);
      root.style.setProperty('--c2b-test-banner-h', '0px');
    };
  }, []);
  if (!IS_TEST_ENV) return null;
  return (
    <div
      ref={ref}
      role="status"
      data-testid="test-env-banner"
      className="sticky top-0 z-[1000] w-full bg-amber-400 text-black text-center text-xs sm:text-sm font-semibold py-1.5 px-3"
    >
      TEST ENVIRONMENT — synthetic demo data only. No real funds, no real e-mails. Not for clients.
    </div>
  );
}
