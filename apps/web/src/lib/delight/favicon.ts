/**
 * Favicon "working…" pulse (Task 4.13, step 7).
 *
 * While a background sync is in flight, the tab icon softly pulses in the
 * brand accent, then restores to the real favicon when things settle.
 * Rendered on a tiny canvas so there's no asset to ship; bails cleanly in
 * any environment without a 2D context (jsdom, headless), and is only ever
 * started when motion is allowed (the caller gates on that).
 */
const SIZE = 32;
const TICK_MS = 110;
const ACCENT = '#0061ff'; // brand blue

let iconLink: HTMLLinkElement | null = null;
let originalHref: string | null = null;
/**
 * A longer-lived favicon replacement sitting *under* the pulse (the pixel
 * easter egg's blocky mark). The pulse restores to this rather than to
 * `originalHref` when it stops, so a sync that finishes while the egg is on
 * doesn't quietly undo it.
 */
let baseOverride: string | null = null;
let timer: number | null = null;
let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let startedAt = 0;

function ensureIconLink(): HTMLLinkElement | null {
  if (typeof document === 'undefined') return null;
  // index.html ships both a .ico (for Safari) and an SVG icon link; browsers
  // that honor dynamic favicon swaps display the SVG one, so pulse that.
  const existing =
    document.querySelector<HTMLLinkElement>('link[rel~="icon"][type="image/svg+xml"]') ??
    document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
  if (existing) return existing;
  const created = document.createElement('link');
  created.rel = 'icon';
  document.head.appendChild(created);
  return created;
}

function roundedRectPath(c: CanvasRenderingContext2D, size: number, pad: number, radius: number) {
  const x = pad;
  const y = pad;
  const w = size - pad * 2;
  const h = size - pad * 2;
  c.beginPath();
  c.moveTo(x + radius, y);
  c.arcTo(x + w, y, x + w, y + h, radius);
  c.arcTo(x + w, y + h, x, y + h, radius);
  c.arcTo(x, y + h, x, y, radius);
  c.arcTo(x, y, x + w, y, radius);
  c.closePath();
}

function drawFrame(now: number): void {
  if (!ctx || !canvas || !iconLink) return;
  const t = (now - startedAt) / 1000;
  const pulse = 0.5 + 0.5 * Math.sin((t / 0.7) * Math.PI); // ~1.4s period
  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.globalAlpha = 0.45 + 0.55 * pulse;
  ctx.fillStyle = ACCENT;
  roundedRectPath(ctx, SIZE, 5, 7);
  ctx.fill();
  ctx.globalAlpha = 1;
  try {
    iconLink.setAttribute('href', canvas.toDataURL('image/png'));
  } catch {
    /* tainted/unavailable canvas — leave the favicon as-is */
  }
}

export function startFaviconPulse(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (timer !== null) return; // already pulsing

  iconLink = ensureIconLink();
  if (!iconLink) return;
  if (originalHref === null) originalHref = iconLink.getAttribute('href');

  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    ctx = canvas.getContext('2d');
  }
  if (!ctx) {
    canvas = null;
    return; // no 2D context (e.g. jsdom) — skip silently
  }

  startedAt = performance.now();
  drawFrame(startedAt);
  timer = window.setInterval(() => drawFrame(performance.now()), TICK_MS);
}

export function stopFaviconPulse(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
  const resting = restingHref();
  if (iconLink && resting !== null) iconLink.setAttribute('href', resting);
}

/** What the tab icon should sit at when nothing transient is playing. */
function restingHref(): string | null {
  return baseOverride ?? originalHref;
}

/**
 * Replace the favicon until further notice, or pass `null` to put the real one
 * back. Used by the pixel easter egg.
 *
 * Capturing `originalHref` here (not just in `startFaviconPulse`) is the
 * load-bearing part: without it, an egg that swaps the icon before the first
 * sync would leave the pulse capturing the *egg's* icon as the original and
 * "restoring" to it forever.
 */
export function setFaviconOverride(href: string | null): void {
  if (typeof document === 'undefined') return;
  iconLink = ensureIconLink();
  if (!iconLink) return;
  if (originalHref === null) originalHref = iconLink.getAttribute('href');

  baseOverride = href;
  // While the pulse is running it owns the href; its stop() lands on the new
  // resting value.
  if (timer !== null) return;
  const resting = restingHref();
  if (resting !== null) iconLink.setAttribute('href', resting);
}
