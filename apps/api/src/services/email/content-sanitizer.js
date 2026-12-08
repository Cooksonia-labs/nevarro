import DOMPurify from 'isomorphic-dompurify';
import { JSDOM } from 'jsdom';

const READING_WORDS_PER_MINUTE = 240;

/**
 * Image hosts that exist purely for open tracking. Anything served from
 * these is dropped outright (the 1x1 rule below catches the long tail).
 */
export const TRACKER_IMAGE_HOSTS = [
  'open.substack.com',
  'click.mailchimp.com',
  'open.mailchimp.com',
  'trk.klclick.com',
  'mailtrack.io',
  'open.convertkit-mail.com',
  'track.constantcontact.com',
  'pixel.app.returnpath.net',
];

/**
 * Query params click-trackers stuff the real destination into. Checked in
 * order; the first param holding an absolute http(s) URL wins. Resolved
 * offline — we never follow redirects at ingestion time (slow, and a
 * server-side request to an attacker-chosen URL).
 */
const REDIRECT_PARAMS = ['url', 'u', 'redirect', 'destination', 'dest', 'target', 'link'];

/**
 * @typedef {object} SanitizedResult
 * @property {string} sanitizedHtml
 * @property {number} wordCount
 * @property {number} estimatedReadMinutes
 * @property {number} readTimeSeconds
 */

/**
 * @param {string} src
 * @returns {boolean}
 */
function isTrackerHost(src) {
  try {
    const host = new URL(src).hostname.toLowerCase();
    return TRACKER_IMAGE_HOSTS.some((tracker) => host === tracker || host.endsWith(`.${tracker}`));
  } catch {
    return false;
  }
}

/**
 * @param {Element} img
 * @returns {boolean}
 */
function isTrackingPixel(img) {
  const width = img.getAttribute('width');
  const height = img.getAttribute('height');
  if (width === '1' || height === '1' || width === '0' || height === '0') return true;
  const style = (img.getAttribute('style') ?? '').toLowerCase();
  return /(?:^|[\s;])(?:width|height)\s*:\s*[01]px/.test(style);
}

/**
 * Best-effort offline unwrap of a click-tracking link: if the href carries
 * the destination in a well-known query param, link straight to it.
 *
 * @param {string} href
 * @returns {string}
 */
export function unwrapClickTracker(href) {
  try {
    const url = new URL(href);
    for (const param of REDIRECT_PARAMS) {
      const candidate = url.searchParams.get(param);
      if (candidate && /^https?:\/\//i.test(candidate)) {
        return candidate;
      }
    }
    return href;
  } catch {
    return href;
  }
}

/**
 * Sanitize a newsletter HTML body for storage and rendering.
 *
 * Order matters: DOMPurify first (scripts, event handlers, dangerous URIs),
 * then tracking-pixel and tracker-host removal, then image proxying and
 * click-tracker unwrapping, and finally reading stats over the surviving
 * text content.
 *
 * @param {string} html
 * @param {object} [opts]
 * @param {string} [opts.proxyBase]  absolute base for the image proxy,
 *   e.g. 'https://api.nevarroapp.com'. Empty string keeps the rewrite relative.
 * @returns {SanitizedResult}
 */
export function sanitizeEmailHtml(html, opts = {}) {
  const proxyBase = opts.proxyBase ?? '';

  const purified = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    // Media elements and the legacy `background` / `poster` attributes each
    // fetch a remote URL from the reader without ever being an `<img src>`, so
    // they bypass the image proxy, the tracker-host list and the 1×1 detector
    // below. `<td background>` is how HTML email has done backgrounds for
    // twenty years, so this is an open-beacon path, not a theoretical one.
    // F-10 (and F-5 for the share layer). `<picture>` stays: once `<source>`
    // is gone it is an inert wrapper around an `<img>` that *is* proxied.
    FORBID_TAGS: ['form', 'input', 'button', 'video', 'audio', 'source', 'track'],
    // The `style` ATTRIBUTE survives the html profile (the `<style>` tag does
    // not). Two things ride out on it, and neither is theoretical:
    //
    //   style="background-image:url(https://tracker/open?u=…)"
    //     fires from the reader on open, leaking IP + UA to the sender. Only
    //     `<img src>` is rewritten through `/proxy/image`, so the tracker-host
    //     list and the 1×1 detector never see this one — it walks straight
    //     past the entire reason the image proxy exists.
    //
    //   style="position:fixed;inset:0;z-index:99999"  on an <a>
    //     an invisible full-viewport link over the reader. On mobile the tap
    //     detector treats an anchor as "not a chrome toggle" and lets it
    //     through, so the tap just navigates.
    //
    // The web reader already drops `style` on read, so this is not a new
    // reading experience — it is the mobile WebView, which has no sanitizer of
    // its own, catching up with it.
    FORBID_ATTR: ['style', 'background', 'poster'],
  });

  const dom = new JSDOM(`<!DOCTYPE html><body>${purified}</body>`);
  const { document } = dom.window;

  for (const img of [...document.querySelectorAll('img')]) {
    const src = img.getAttribute('src') ?? '';
    if (!/^https?:\/\//i.test(src) || isTrackingPixel(img) || isTrackerHost(src)) {
      img.remove();
      continue;
    }
    img.setAttribute('src', `${proxyBase}/proxy/image?url=${encodeURIComponent(src)}`);
    img.removeAttribute('srcset');
  }

  for (const anchor of [...document.querySelectorAll('a[href]')]) {
    const href = anchor.getAttribute('href') ?? '';
    if (/^https?:\/\//i.test(href)) {
      anchor.setAttribute('href', unwrapClickTracker(href));
      anchor.setAttribute('rel', 'noopener noreferrer');
      anchor.setAttribute('target', '_blank');
    }
  }

  const text = document.body.textContent ?? '';
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const estimatedReadMinutes = Math.max(1, Math.round(wordCount / READING_WORDS_PER_MINUTE));
  const readTimeSeconds = Math.max(30, Math.round((wordCount / READING_WORDS_PER_MINUTE) * 60));

  return {
    sanitizedHtml: document.body.innerHTML,
    wordCount,
    estimatedReadMinutes,
    readTimeSeconds,
  };
}
