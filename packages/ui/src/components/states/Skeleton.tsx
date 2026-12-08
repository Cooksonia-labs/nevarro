import type { CSSProperties } from 'react';

interface Props {
  /** Width — e.g. '100%', '12rem', 240. Defaults to full width. */
  width?: number | string;
  /** Height — e.g. '1rem', 16. Default 12px. */
  height?: number | string;
  /** Tailwind classes for border-radius / margin / alignment. */
  className?: string;
  /** Render as `<span>` instead of `<div>` for inline placeholders. */
  inline?: boolean;
  /**
   * Opt-in brand-accent shimmer sweep instead of the default pulse
   * (Task 4.13). Gate this on motion at the call site — pass `false`
   * when motion is reduced. The sweep also self-hides under the OS
   * `prefers-reduced-motion` setting as a backstop.
   */
  shimmer?: boolean;
}

/**
 * Token-only skeleton block. Pulses with `--n-200`/`--n-150` so it
 * reads in both themes. Compose multiple Skeletons to mirror a row
 * shape; don't reach for a spinner for any content load that lasts
 * more than ~200ms.
 *
 * With `shimmer`, a low-opacity brand-accent highlight sweeps across
 * instead of the pulse — a little more alive for hero loading surfaces.
 *
 * Both branches quiet themselves under the OS `prefers-reduced-motion`
 * setting — `motion-reduce:` rather than `useMotionEnabled()`, because this
 * package can't import the web app's delight prefs. That means the OS setting
 * only: the in-app "Reduce motion & effects" switch can quiet the shimmer at
 * the call site (pass `shimmer={false}`) but does not reach the pulse. Callers
 * that need the full gate should render nothing rather than a still skeleton.
 */
export function Skeleton({ width = '100%', height = 12, className, inline, shimmer }: Props) {
  const style: CSSProperties = {
    width: typeof width === 'number' ? `${width}px` : width,
    height: typeof height === 'number' ? `${height}px` : height,
  };
  const Tag = inline ? 'span' : 'div';
  return (
    <Tag
      aria-hidden
      data-testid="skeleton"
      style={style}
      className={[
        'rounded bg-[color:var(--n-200)]',
        shimmer ? 'relative overflow-hidden' : 'animate-pulse motion-reduce:animate-none',
        inline ? 'inline-block align-middle' : 'block',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {shimmer ? (
        <span
          aria-hidden
          className="absolute inset-0 -translate-x-full animate-shimmer motion-reduce:hidden"
          style={{
            background:
              'linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 18%, transparent), transparent)',
          }}
        />
      ) : null}
    </Tag>
  );
}
