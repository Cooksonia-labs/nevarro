import { defineConfig, devices } from '@playwright/test';

/**
 * Touch config — the rails on a **real touch viewport**.
 *
 * Every Playwright project in this repo was `devices['Desktop Chrome']`, and the
 * visual config uses a 900×1400 desktop window. A narrow desktop window is not a
 * phone: it has no `hasTouch`, so `page.touchscreen` is unavailable, momentum
 * and snap resting positions are never exercised, and `:hover` still resolves —
 * which is exactly the state in which the rail's arrows are supposed to stay
 * hidden. "Tested on touch" was unprovable until this existed.
 *
 * Web-only like the public-routes a11y config: the specs drive
 * `/dev/home-fixtures` and `/dev/entity-fixtures`, which render real components
 * from seeded props and need neither the API nor the database.
 */
const TOUCH_BASE_URL = process.env.TOUCH_BASE_URL ?? 'http://localhost:5173';

export default defineConfig({
  testDir: './e2e-touch',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  reporter: [['list']],
  use: {
    baseURL: TOUCH_BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      /**
       * A real device descriptor — `hasTouch`, `isMobile`, mobile UA, DPR 3 —
       * on Chromium.
       *
       * Deliberately **not** `devices['iPhone 13']`, whose
       * `defaultBrowserType` is webkit: that engine is not installed here, and
       * Playwright's WebKit is not iOS Safari regardless (it has already been
       * caught reporting codec and service-worker behaviour that real iOS does
       * not have). Naming the project `iphone` on top of it would claim
       * coverage this does not have. Genuine iOS Safari means a device lab, and
       * that is a separate piece of work.
       */
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @nevarro/web dev',
      url: TOUCH_BASE_URL,
      reuseExistingServer: true,
      timeout: 60_000,
      cwd: '../..',
    },
  ],
});
