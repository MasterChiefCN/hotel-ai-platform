import { defineConfig } from '@playwright/test';

const useBuiltWeb = process.env.PLAYWRIGHT_USE_BUILT_WEB === '1';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: process.env.CI ? 2 : 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { browserName: 'chromium', trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'pnpm exec tsx tests/support/e2e-server.ts',
      url: 'http://127.0.0.1:4000/api/v1/auth/options',
      reuseExistingServer: false,
      timeout: 120000,
    },
    {
      command: useBuiltWeb ? 'pnpm --filter @hotel/web start' : 'pnpm dev:web',
      url: 'http://127.0.0.1:3000',
      reuseExistingServer: !useBuiltWeb && !process.env.CI,
      timeout: 120000,
    },
    {
      command: 'pnpm dev:admin',
      url: 'http://127.0.0.1:3001',
      reuseExistingServer: !process.env.CI,
      timeout: 120000,
    },
  ],
});
