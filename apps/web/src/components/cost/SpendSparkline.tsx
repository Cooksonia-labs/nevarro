import type { MonthSpendPoint } from '@nevarro/api-client';

interface Props {
  data: MonthSpendPoint[];
  width?: number;
  height?: number;
  ariaLabel?: string;
}

/**
 * Minimal SVG sparkline. Stroke + fill use CSS vars so the line reads
 * in both light and dark themes without per-theme overrides. No axes,
 * no labels — strictly a glance shape.
 */
export function SpendSparkline({ data, width = 240, height = 56, ariaLabel }: Props) {
  if (data.length === 0) {
    return (
      <svg
        role="img"
        aria-label={ariaLabel ?? 'Empty spend history'}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
      />
    );
  }

  const padding = 2;
  const innerW = width - padding * 2;
  const innerH = height - padding * 2;
  const max = Math.max(1, ...data.map((p) => p.totalCents));
  const stepX = data.length > 1 ? innerW / (data.length - 1) : 0;

  const points = data.map((p, i) => {
    const x = padding + i * stepX;
    const y = padding + innerH - (p.totalCents / max) * innerH;
    return { x, y };
  });
  const line = points.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');
  const area = `${line} L ${points[points.length - 1]!.x} ${padding + innerH} L ${points[0]!.x} ${padding + innerH} Z`;

  const lastPoint = points[points.length - 1]!;

  return (
    <svg
      role="img"
      aria-label={ariaLabel ?? `Monthly spend over the last ${data.length} months`}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
    >
      <path d={area} fill="var(--chart-accent)" fillOpacity={0.12} />
      <path
        d={line}
        fill="none"
        stroke="var(--chart-accent)"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={lastPoint.x} cy={lastPoint.y} r={2.5} fill="var(--chart-accent)" />
    </svg>
  );
}
