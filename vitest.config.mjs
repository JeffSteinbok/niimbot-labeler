import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          include: ['tests/*.node.test.js', 'tests/*.test.mjs'],
        },
      },
      {
        test: {
          name: 'browser',
          testTimeout: 15000,
          include: ['tests/*.browser.test.js'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['*.js'],
      exclude: ['qrcode.js'],
      reporter: [['text', { skipFull: false }], 'html'],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 85 },
    },
  },
});
