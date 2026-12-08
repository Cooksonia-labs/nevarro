import { defineConfig, devices } from '@playwright/test';

const VISUAL_BASE_URL = process.env.VISUAL_BASE_URL ?? 'http://localhost:5173';

export default defineConfig({
  testDir: './e2e-visual',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
    },
  },
  use: {
    // Overridable because the port is a *shared* local resource. The default is
    // the usual dev server, but two worktrees running this at once would
    // otherwise both claim 5173 — and with `reuseExistingServer: true` below,
    // the second one silently measures the first one's code instead of its own.
    baseURL: VISUAL_BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 900, height: 1400 } },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @nevarro/web dev',
      url: VISUAL_BASE_URL,
      reuseExistingServer: true,
      timeout: 60_000,
      cwd: '../..',
    },
  ],
});
