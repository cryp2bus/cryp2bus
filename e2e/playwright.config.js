import { defineConfig } from '@playwright/test';

// End-to-end tests against the TEST site (github.io) and the TEST Supabase project. Never PROD.
const base = (process.env.C2B_E2E_BASE_URL || 'https://cryp2bus.github.io/cryp2bus-test').replace(/\/$/, '');
export default defineConfig({
  testDir: './tests',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  globalSetup: './setup.js',
  globalTeardown: './teardown.js',
  use: {
    baseURL: `${base}/`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    // The real Turnstile widget issues dummy tokens to browsers that expose navigator.webdriver,
    // so hide the automation flag. Run headed (xvfb-run -a npx playwright test --headed) on TEST.
    launchOptions: {
      args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
      ...(process.env.C2B_E2E_CHROME ? { executablePath: process.env.C2B_E2E_CHROME } : {}),
    },
  },
});
