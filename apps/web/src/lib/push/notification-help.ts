/**
 * Per-browser "how to re-enable notifications" steps for the Settings UI.
 *
 * Once a user hits "Block" on the permission prompt, the browser never asks
 * again — the only way back is through browser chrome we can't open for them.
 * The best we can do is spell out the exact clicks for their browser.
 */

export type BrowserFamily = 'chromium' | 'safari' | 'firefox' | 'other';

export function detectBrowserFamily(userAgent: string): BrowserFamily {
  if (/firefox\//i.test(userAgent)) return 'firefox';
  // Edge/Arc/Brave/Opera all carry "Chrome/" and use the same site-settings UI.
  if (/chrome\/|chromium\//i.test(userAgent)) return 'chromium';
  if (/safari\//i.test(userAgent)) return 'safari';
  return 'other';
}

const STEPS: Record<BrowserFamily, string[]> = {
  chromium: [
    'Click the lock (or tune) icon to the left of the address bar.',
    'Find “Notifications” and switch it to Allow (it may be under Site settings).',
    'Reload this page, then press Enable again.',
  ],
  safari: [
    'Open Safari → Settings… → Websites → Notifications.',
    'Find this site in the list and choose “Allow”.',
    'Reload this page, then press Enable again.',
  ],
  firefox: [
    'Click the permissions icon to the left of the address bar.',
    'Next to “Send notifications”, remove the Blocked setting.',
    'Reload this page, then press Enable again.',
  ],
  other: [
    'Open your browser’s settings and find the notification permissions for this site.',
    'Change this site from Block to Allow.',
    'Reload this page, then press Enable again.',
  ],
};

/** Ordered re-enable steps for the current (or given) browser. */
export function notificationReenableSteps(
  userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): string[] {
  return STEPS[detectBrowserFamily(userAgent)];
}
