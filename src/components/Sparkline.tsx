/**
 * A tiny inline SVG line chart. No dependencies, no axes, no animation —
 * just the shape of a trend next to a number.
 */

import { memo } from 'react';

export interface SparklineProps {
  /** The series, oldest first. Fewer than 2 points renders a flat baseline. */
  values: readonly number[];
  width?: number;
  height?: number;
  /** CSS colour of the line. Defaults to the accent colour. */
  stroke?: string;
  /** Shade the area under the line. */
  fill?: boolean;
  /** Force the vertical range. By default the data's own min/max are used. */
  min?: number;
  max?: number;
  /** Draw a dot on the final point. Default true. */
  showLast?: boolean;
  /**
   * `'up'` (default) treats larger values as better, `'down'` treats smaller as
   * better. Only affects the colour of the last-point dot.
   */
  goodDirection?: 'up' | 'down';
  label?: string;
  className?: string;
}

function SparklineImpl({
  values,
  width = 96,
  height = 24,
  stroke = 'var(--accent)',
  fill = false,
  min,
  max,
  showLast = true,
  goodDirection = 'up',
  label = 'trend',
  className,
}: SparklineProps) {
  const pad = 2;
  const w = width - pad * 2;
  const h = height - pad * 2;

  const finite = values.filter((v) => Number.isFinite(v));
  const lo = min ?? (finite.length ? Math.min(...finite) : 0);
  const hi = max ?? (finite.length ? Math.max(...finite) : 1);
  const span = hi - lo || 1;

  const points = finite.map((v, i) => {
    const x = pad + (finite.length === 1 ? w / 2 : (i / (finite.length - 1)) * w);
    const y = pad + h - ((v - lo) / span) * h;
    return [x, y] as const;
  });

  const path =
    points.length === 0
      ? `M ${pad} ${pad + h / 2} L ${pad + w} ${pad + h / 2}`
      : points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');

  const area =
    points.length > 1
      ? `${path} L ${points[points.length - 1][0].toFixed(2)} ${pad + h} L ${points[0][0].toFixed(2)} ${pad + h} Z`
      : null;

  const last = points[points.length - 1];
  const improving =
    finite.length > 1
      ? goodDirection === 'up'
        ? finite[finite.length - 1] >= finite[0]
        : finite[finite.length - 1] <= finite[0]
      : true;

  return (
    <svg
      className={['sparkline', className].filter(Boolean).join(' ')}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      focusable="false"
    >
      {fill && area ? <path d={area} fill={stroke} opacity={0.14} stroke="none" /> : null}
      <path
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {showLast && last ? (
        <circle
          cx={last[0]}
          cy={last[1]}
          r={2}
          fill={improving ? 'var(--good)' : 'var(--bad)'}
          stroke="none"
        />
      ) : null}
    </svg>
  );
}

/** Inline trend line. Memoised; pass a stable `values` array where possible. */
export const Sparkline = memo(SparklineImpl);

export default Sparkline;
