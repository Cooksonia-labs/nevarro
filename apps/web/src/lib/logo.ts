import { API_BASE } from './config';

// The size buckets this URL is built from. `sz` is advisory: the proxy always
// serves the highest-resolution mark it can find and lets the browser scale it
// down (see apps/api/src/routes/logo.ts). Keeping the buckets coarse means
// several render sizes share one URL, so the browser cache is reused.
const ALLOWED_SIZES = [32, 64, 128, 256] as const;

/**
 * Absolute URL to our server-side logo proxy (`GET /logo`) for a sender domain.
 * The proxy resolves + caches the favicon and serves it from our own origin, so
 * the browser never talks to a third-party favicon service — which newsletters a
 * user reads stays private. We request roughly 2× the render size (retina) and
 * clamp to a bucket, though the proxy may serve something larger.
 */
export function logoUrl(domain: string, renderSize = 36): string {
  const host =
    domain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split('/')[0] ?? '';
  const target = renderSize * 2;
  const sz = ALLOWED_SIZES.find((s) => s >= target) ?? 256;
  const base = API_BASE.replace(/\/$/, '');
  return `${base}/logo?domain=${encodeURIComponent(host)}&sz=${sz}`;
}
