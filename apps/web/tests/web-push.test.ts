import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isInstalledStandalone,
  isIosWebKit,
  pushUnsupportedReason,
  subscribeBrowser,
} from '../src/lib/push/web-push';

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

/** Swap in a navigator/window shape without leaking it into the next test. */
function stubEnvironment(opts: {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  displayModeStandalone?: boolean;
  pushCapable?: boolean;
}) {
  vi.stubGlobal('navigator', {
    userAgent: opts.userAgent ?? MAC_UA,
    platform: opts.platform ?? 'MacIntel',
    maxTouchPoints: opts.maxTouchPoints ?? 0,
    ...(opts.standalone === undefined ? {} : { standalone: opts.standalone }),
    ...(opts.pushCapable ? { serviceWorker: {} } : {}),
  });
  const win: Record<string, unknown> = {
    matchMedia: () => ({ matches: opts.displayModeStandalone === true }),
  };
  if (opts.pushCapable) {
    win.PushManager = function PushManager() {};
    win.Notification = function Notification() {};
  }
  vi.stubGlobal('window', win);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('iOS detection', () => {
  it('recognises an iPhone', () => {
    stubEnvironment({ userAgent: IPHONE_UA });
    expect(isIosWebKit(IPHONE_UA)).toBe(true);
  });

  // iPadOS 13+ ships a desktop UA string; the touch-points pair is the only
  // reliable tell, and without it every iPad falls into the dead-end branch.
  it('recognises an iPad that reports a desktop user agent', () => {
    stubEnvironment({ userAgent: MAC_UA, platform: 'MacIntel', maxTouchPoints: 5 });
    expect(isIosWebKit(MAC_UA)).toBe(true);
  });

  it('does not mistake a real Mac for an iPad', () => {
    stubEnvironment({ userAgent: MAC_UA, platform: 'MacIntel', maxTouchPoints: 0 });
    expect(isIosWebKit(MAC_UA)).toBe(false);
  });

  it('reads navigator.standalone and the display-mode media query', () => {
    stubEnvironment({ userAgent: IPHONE_UA, standalone: true });
    expect(isInstalledStandalone()).toBe(true);

    stubEnvironment({ userAgent: MAC_UA, displayModeStandalone: true });
    expect(isInstalledStandalone()).toBe(true);

    stubEnvironment({ userAgent: MAC_UA });
    expect(isInstalledStandalone()).toBe(false);
  });
});

describe('pushUnsupportedReason', () => {
  it('is null when push is actually supported', () => {
    stubEnvironment({ pushCapable: true });
    expect(pushUnsupportedReason()).toBeNull();
  });

  // The whole point: on iOS this is recoverable by installing, so it must not
  // collapse into the same answer as a browser that will never support push.
  it('distinguishes an uninstalled iPhone from a genuinely unsupported browser', () => {
    stubEnvironment({ userAgent: IPHONE_UA, pushCapable: false });
    expect(pushUnsupportedReason()).toBe('ios-needs-install');

    stubEnvironment({ userAgent: MAC_UA, maxTouchPoints: 0, pushCapable: false });
    expect(pushUnsupportedReason()).toBe('unsupported');
  });

  it('does not ask an already-installed iOS app to install again', () => {
    stubEnvironment({ userAgent: IPHONE_UA, standalone: true, pushCapable: false });
    expect(pushUnsupportedReason()).toBe('unsupported');
  });
});

/**
 * iOS web push is only available to an installed site, so the install has to
 * actually work. A manifest missing `start_url` still passes a casual look —
 * it installs, then launches at whatever page happened to be open.
 */
describe('site.webmanifest install requirements', () => {
  // `process.cwd()` is the web workspace root under vitest — same approach as
  // csp-inline-hashes.test.ts, which reads index.html and the Caddyfile.
  const manifest = JSON.parse(
    readFileSync(join(process.cwd(), 'public/site.webmanifest'), 'utf8'),
  ) as Record<string, unknown> & { icons?: { sizes?: string }[] };

  it('declares the fields an installable app needs', () => {
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
  });

  it('ships both icon sizes install prompts require', () => {
    const sizes = (manifest.icons ?? []).map((i) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
  });
});

describe('subscribeBrowser permission ordering', () => {
  let order: string[];
  let requestPermission: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    order = [];
    requestPermission = vi.fn(async () => {
      order.push('requestPermission');
      return 'granted' as NotificationPermission;
    });

    const registration = {
      pushManager: {
        getSubscription: async () => null,
        subscribe: async () => ({
          endpoint: 'https://push.example/abc',
          toJSON: () => ({
            endpoint: 'https://push.example/abc',
            keys: { p256dh: 'p', auth: 'a' },
          }),
        }),
      },
    };

    vi.stubGlobal('navigator', {
      userAgent: MAC_UA,
      platform: 'MacIntel',
      maxTouchPoints: 0,
      serviceWorker: {
        register: async () => registration,
        ready: Promise.resolve(registration),
      },
    });
    vi.stubGlobal('window', { PushManager: function () {}, Notification: function () {} });
    vi.stubGlobal('Notification', { requestPermission, permission: 'default' });
    vi.stubGlobal('atob', (s: string) => Buffer.from(s, 'base64').toString('binary'));
  });

  /**
   * Safari only honours a permission request while it can still attribute it to
   * the user's click. Awaiting the VAPID fetch first can spend that window and
   * the prompt never appears — with no error thrown, so nothing else catches it.
   * This asserts the order, which is the only observable part of the guarantee.
   */
  it('prompts for permission before fetching the VAPID key', async () => {
    const getVapidKey = vi.fn(async () => {
      order.push('getVapidKey');
      return 'BCk7Ur8VOpC6NYswdagyy40Tl6U';
    });

    await subscribeBrowser(getVapidKey);

    expect(order).toEqual(['requestPermission', 'getVapidKey']);
  });

  it('never fetches the key when permission is refused', async () => {
    requestPermission.mockResolvedValue('denied' as NotificationPermission);
    const getVapidKey = vi.fn(async () => 'BCk7Ur8VOpC6NYswdagyy40Tl6U');

    await expect(subscribeBrowser(getVapidKey)).rejects.toThrow(/blocked/i);
    expect(getVapidKey).not.toHaveBeenCalled();
  });
});
