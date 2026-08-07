/**
 * A row of compact label/value stats. Lives in the `DrillShell` top bar, but
 * works anywhere.
 */

import type { ReactNode } from 'react';

/** Colour emphasis for a stat value. */
export type StatTone = 'default' | 'good' | 'bad' | 'warn' | 'muted';

/** One label/value pair. */
export interface StatItem {
  /** Small caption, e.g. `"reps"`. */
  label: ReactNode;
  /** The number/text. Rendered monospace unless `mono` is false. */
  value: ReactNode;
  tone?: StatTone;
  /** Render the value in the monospace face. Default true. */
  mono?: boolean;
  /** Tooltip. */
  title?: string;
}

export interface StatBarProps {
  items: StatItem[];
  /** Push the row to the right (as in the drill top bar). */
  align?: 'left' | 'right' | 'center';
  className?: string;
  /** Extra nodes appended after the items (e.g. a `<TimerDisplay />`). */
  children?: ReactNode;
}

/**
 * ```tsx
 * <StatBar items={[
 *   { label: 'reps', value: 42 },
 *   { label: 'accuracy', value: '95%', tone: 'good' },
 *   { label: 'avg', value: '0.62s' },
 * ]} />
 * ```
 */
export function StatBar({ items, align = 'left', className, children }: StatBarProps) {
  return (
    <div className={['statbar', `statbar--${align}`, className].filter(Boolean).join(' ')}>
      {items.map((item, i) => (
        <div className="stat" key={i} title={item.title}>
          <span className="stat__label">{item.label}</span>
          <span
            className={['stat__value', `tone-${item.tone ?? 'default'}`, item.mono === false ? '' : 'mono']
              .filter(Boolean)
              .join(' ')}
          >
            {item.value}
          </span>
        </div>
      ))}
      {children}
    </div>
  );
}

export default StatBar;
