import { defineConfig } from '@playwright/test';

// Real testnet, real transactions: slow on purpose, one at a time (friendbot limits by IP).
export default defineConfig({
  testDir: 'e2e', timeout: 420_000, expect: { timeout: 90_000 }, workers: 1, retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/report.json' }]],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:4173/', viewport: { width: 1280, height: 900 }, trace: 'off', screenshot: 'only-on-failure',
    ...(process.env.CHROME ? { launchOptions: { executablePath: process.env.CHROME, args: ['--no-sandbox'] } } : {}),
  },
  ...(process.env.BASE_URL ? {} : { webServer: { command: 'npm run preview', port: 4173, reuseExistingServer: true } }),
});
