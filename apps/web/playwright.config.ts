import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @nevarro/api dev',
      url: 'http://localhost:3000/health',
      reuseExistingServer: true,
      timeout: 60_000,
      cwd: '../..',
      env: {
        NODE_ENV: 'development',
        PORT: '3000',
        DATABASE_URL: 'postgresql://nevarro:nevarro@localhost:5432/nevarro',
        REDIS_URL: 'redis://localhost:6379',
        JWT_SECRET: 'e2e-jwt-secret-at-least-32-chars-long!!',
        JWT_EXPIRES_IN: '7d',
        COOKIE_DOMAIN: '',
        COOKIE_SECURE: 'false',
        WEB_ORIGIN: 'http://localhost:5173',
        POSTMARK_INBOUND_SECRET: 'e2e-secret',
        // R2 is required by config but never exercised in e2e — dummy values
        // so the API boots (otherwise config validation throws on startup).
        R2_ACCOUNT_ID: 'e2e',
        R2_ACCESS_KEY_ID: 'e2e',
        R2_SECRET_ACCESS_KEY: 'e2e',
        R2_BUCKET: 'e2e',
      },
    },
    {
      command: 'pnpm dev',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
