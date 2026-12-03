import { IS_TEST_ENV } from '@/lib/c2bEnv';

/** Visible on TEST builds only: synthetic data, no real money, no real e-mails. */
export default function TestEnvBanner() {
  if (!IS_TEST_ENV) return null;
  return (
    <div
      role="status"
      data-testid="test-env-banner"
      className="sticky top-0 z-[1000] w-full bg-amber-400 text-black text-center text-xs sm:text-sm font-semibold py-1.5 px-3"
    >
      TEST ENVIRONMENT — synthetic demo data only. No real funds, no real e-mails. Not for clients.
    </div>
  );
}
