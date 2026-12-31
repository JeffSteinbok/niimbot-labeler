import { defineConfig } from '@playwright/test';

// Set PLAYWRIGHT_BASE_URL to the deployed app directory to run this same suite on Pages.
const target = process.env.PLAYWRIGHT_BASE_URL;
const baseURL = target ? target.replace(/\/?$/, '/') : 'http://127.0.0.1:4173/';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  timeout: 45_000,
  expect: { timeout: 20_000 }, // Slow virtual replies and paced packet writes take seconds.
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  use: { baseURL, serviceWorkers: 'block' },
  webServer: target ? undefined : {
    command: 'node tests/browser/server.mjs',
    url: baseURL,
    reuseExistingServer: false,
  },
});
