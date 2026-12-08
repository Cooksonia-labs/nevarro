import type { Milestone } from './milestones';

/**
 * Render a milestone as a shareable PNG card (Task 4.13, step 5).
 *
 * Drawn on a throwaway canvas at OG-card proportions — no asset, no
 * dependency. Returns a data URL, or null where there's no 2D context
 * (jsdom / headless), so callers can skip the download gracefully.
 */
const W = 600;
const H = 315;

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): void {
  const words = text.split(' ');
  let line = '';
  let cursorY = y;
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      ctx.fillText(line, x, cursorY);
      line = word;
      cursorY += lineHeight;
    } else {
      line = candidate;
    }
  }
  if (line) ctx.fillText(line, x, cursorY);
}

export function renderMilestoneImage(milestone: Milestone): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#f8fafc'; // n-50
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#0061ff'; // brand-blue stripe
  ctx.fillRect(0, 0, W, 8);

  ctx.fillStyle = '#475569'; // n-600 wordmark
  ctx.font = '600 18px Inter, system-ui, sans-serif';
  ctx.fillText('nevarro', 40, 64);

  ctx.fillStyle = '#111e30'; // n-900 title
  ctx.font = '700 40px Inter, system-ui, sans-serif';
  wrapText(ctx, milestone.title, 40, 150, W - 80, 46);

  ctx.fillStyle = '#475569'; // n-600 subtitle
  ctx.font = '400 20px Inter, system-ui, sans-serif';
  wrapText(ctx, milestone.subtitle, 40, 232, W - 80, 28);

  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
