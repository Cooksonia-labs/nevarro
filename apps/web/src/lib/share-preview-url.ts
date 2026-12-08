/**
 * Build the OG-preview URL for a share token.
 *
 * This points at the API's `GET /shares/:token/preview` endpoint, which
 * serves an HTML page full of `og:*` / `twitter:card` meta tags — so
 * Slack / iMessage / Twitter unfurl the issue's OG image + description —
 * and meta-refreshes real browsers on to the SPA reader at `/s/:token`.
 *
 * Crawlers need this API URL rather than the SPA `/s/:token` URL because
 * the SPA renders its meta tags client-side, which crawlers don't run.
 */
export function buildSharePreviewUrl(apiBase: string, token: string): string {
  return `${apiBase.replace(/\/$/, '')}/shares/${encodeURIComponent(token)}/preview`;
}
