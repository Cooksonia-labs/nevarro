import { expect, test } from '@playwright/test';

test('signup lands in the add-newsletters onboarding; settings loads; sign out returns to login', async ({
  page,
}) => {
  const email = `e2e-${Date.now()}@example.com`;
  const password = 'e2e-password-1234';

  await page.goto('/signup');

  await page.getByLabel(/email/i).fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirm"]').fill(password);
  await page.getByRole('button', { name: /create account/i }).click();

  // Onboarding opens on the interest picker (step 1). Continuing / skipping it
  // advances to the "Add newsletters" discovery surface — the in-app
  // search-and-subscribe flow that replaced the old forwarding setup wizard.
  await page.waitForURL('**/onboarding');
  await expect(page.getByRole('heading', { name: /what are you into/i })).toBeVisible();
  await page.getByRole('button', { name: /skip for now/i }).click();
  await expect(page.getByTestId('newsletter-discover')).toBeVisible();

  // Settings renders the profile section for the fresh account. The per-user
  // delivery address is internal-only and never shown in the UI.
  await page.goto('/settings');
  await expect(page.getByText(email)).toBeVisible();

  // Sign out lives in the app chrome.
  await page
    .getByRole('button', { name: /sign out/i })
    .first()
    .click();
  await expect(page).toHaveURL('/login');
});
