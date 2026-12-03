# End-to-end tests (TEST environment only)

Playwright story against the TEST site (`https://cryp2bus.github.io/cryp2bus-test/`) and the TEST Supabase project:

1. sign-up, sign-out, sign-in;
2. desk request: client asks → ops quotes → client accepts → ops records execution → compliance confirms;
3. marketplace trade: seller publishes → buyer offers → seller accepts (trade) → ops records deposit → compliance confirms
   → buyer reports payment → seller confirms → ops records release → compliance confirms → completed; chat message;
4. dispute: buyer opens a case and uploads evidence → ops cannot decide → compliance #1 proposes → compliance #2 approves.

`setup.js` creates fresh users for every run (`e2e-<run>-*@example.test`, TOTP enrolled for staff) and approved
fixture companies "E2E … GmbH" with the TEST service key. It refuses the PROD project ref.

```bash
cd e2e && npm ci
C2B_E2E_SUPABASE_URL=https://<test-ref>.supabase.co C2B_E2E_SERVICE_KEY=... C2B_E2E_ANON_KEY=... \
  [C2B_E2E_CHROME=/usr/bin/google-chrome] [C2B_E2E_SHOTS=/path/for/screenshots] npx playwright test
```

In CI the TEST site repository runs it after each TEST deploy (`e2e.yml` there). Node 24 needs Playwright ≥ 1.5x.
