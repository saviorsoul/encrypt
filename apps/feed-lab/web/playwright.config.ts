import { defineConfig, devices } from '@playwright/test';

const PORT = 5174;
const baseURL = `https://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  globalTeardown: './e2e/fixtures/globalTeardown.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    ignoreHTTPSErrors: true,
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'npm run dev',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    ignoreHTTPSErrors: true,
    env: {
      FEED_LAB_DEV_HTTPS: 'true',
      VITE_FEED_LAB_DEV_HOSTNAME: 'localhost',
      // The suite targets an open-mode API (keys auto-register on import,
      // ADR 0028). Pin the client flag so guide variants and send gating do
      // not depend on whatever the invoking shell happens to export.
      VITE_FEED_INVITATIONAL_ONLY: 'false',
    },
  },
});
