import { expect, test as setup } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Authenticates a fresh user for the authed-route axe pass and saves the
 * session as storageState. A brand-new signup keeps the run hermetic (no
 * dependency on seeded data).
 *
 * Onboarding must be **completed**, not just entered: the Home shell reads
 * `user.onboardingStep` and sends a half-onboarded user back to `/onboarding`.
 * Stopping at the first screen (as this setup used to) would leave every
 * `/home` audit silently scanning the onboarding page instead of the Home it
 * claims to cover.
 */
const authFile = fileURLToPath(new URL('./.auth/user.json', import.meta.url));

setup('authenticate', async ({ page }) => {
  const email = `a11y-${Date.now()}@example.com`;
  const password = 'a11y-password-1234';

  await page.goto('/signup');
  await page.getByLabel(/email/i).fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirm"]').fill(password);
  await page.getByRole('button', { name: /create account/i }).click();
  // Fresh signup authenticates and lands on the onboarding flow.
  await page.waitForURL('**/onboarding', { timeout: 15_000 });

  // Step 1 — topics. Skipping keeps the run independent of the catalog.
  await page.getByRole('button', { name: /skip for now/i }).click();
  // Step 2 — discovery. Finishing persists the completed step server-side.
  await page.getByRole('button', { name: /open my inbox/i }).click();
  await page.waitForURL('**/home', { timeout: 15_000 });

  // First-run quick guide fires here. Dismiss it explicitly (rather than
  // racing the effect that writes its once-per-browser flag) so the saved
  // storageState reliably carries "seen" and the audits below get a clean
  // Home. The guide gets its own axe case in axe-authed.spec.ts.
  await page.getByTestId('home-guide-close').click();
  await expect(page.getByTestId('home-guide')).toBeHidden();

  mkdirSync(dirname(authFile), { recursive: true });
  await page.context().storageState({ path: authFile });
});
