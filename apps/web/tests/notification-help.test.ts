import { describe, expect, it } from 'vitest';
import { detectBrowserFamily, notificationReenableSteps } from '../src/lib/push/notification-help';

const UA = {
  chrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.2592.87',
  safari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:127.0) Gecko/20100101 Firefox/127.0',
};

describe('detectBrowserFamily', () => {
  it('classifies the major engines', () => {
    expect(detectBrowserFamily(UA.chrome)).toBe('chromium');
    expect(detectBrowserFamily(UA.edge)).toBe('chromium');
    expect(detectBrowserFamily(UA.safari)).toBe('safari');
    expect(detectBrowserFamily(UA.firefox)).toBe('firefox');
    expect(detectBrowserFamily('curl/8.0')).toBe('other');
  });
});

describe('notificationReenableSteps', () => {
  it('returns ordered, non-empty steps for every family', () => {
    for (const ua of [UA.chrome, UA.safari, UA.firefox, 'unknown']) {
      const steps = notificationReenableSteps(ua);
      expect(steps.length).toBeGreaterThanOrEqual(3);
      for (const step of steps) expect(step.length).toBeGreaterThan(10);
    }
  });

  it('mentions the browser-specific entry point', () => {
    expect(notificationReenableSteps(UA.chrome)[0]).toMatch(/lock/i);
    expect(notificationReenableSteps(UA.safari)[0]).toMatch(/Safari/);
    expect(notificationReenableSteps(UA.firefox)[0]).toMatch(/permissions icon/i);
  });
});
