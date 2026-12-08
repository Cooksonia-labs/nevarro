import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * Authed-route accessibility (Task 4.14 step 1, logged-in surface). Boots the
 * API + web, signs up a fresh user in a `setup` project, then runs axe over
 * the authed routes using that saved session. Needs Postgres + Redis (the
 * `db:up` stack / the CI service containers).
 */
const authFile = fileURLToPath(new URL('./e2e-a11y/.auth/user.json', import.meta.url));

export default defineConfig({
  testDir: './e2e-a11y',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'authed',
      testMatch: /axe-authed\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: authFile },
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
        // R2 is required by config but never exercised here — dummy values so
        // the API boots (otherwise config validation throws on startup).
        R2_ACCOUNT_ID: 'e2e',
        R2_ACCESS_KEY_ID: 'e2e',
        R2_SECRET_ACCESS_KEY: 'e2e',
        R2_BUCKET: 'e2e',
      },
    },
    {
      command: 'pnpm --filter @nevarro/web dev',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 60_000,
      cwd: '../..',
    },
  ],
});
