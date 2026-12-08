import { defineConfig, devices } from '@playwright/test';

/**
 * Accessibility config (Task 4.14 step 1). Runs axe-core against the
 * public routes — the ones that render without an authenticated session
 * or the API — so the pass needs only the web dev server. Authed-route
 * coverage is tracked as a follow-up (it needs a seeded login fixture).
 */
export default defineConfig({
  testDir: './e2e-a11y',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      // Public routes only — authed coverage lives in the authed config.
      testMatch: /axe(-rails)?\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @nevarro/web dev',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 60_000,
      cwd: '../..',
    },
  ],
});
