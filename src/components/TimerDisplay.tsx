/**
 * Live readout for a {@link DrillTimer}.
 *
 * Isolated on purpose: it subscribes to the timer itself and re-renders at
 * 10 fps, so the drill around it stays still while the clock runs.
 */

import { memo } from 'react';
import type { DrillTimer } from './useTimer';
import { formatClock, formatElapsed, useElapsed } from './useTimer';

export interface TimerDisplayProps {
  timer: DrillTimer;
  /** `'seconds'` -> `12.34`; `'clock'` -> `1:35.0`. Default `'seconds'`. */
  format?: 'seconds' | 'clock';
  /** Decimal places. Default 2 for seconds, 1 for clock. */
  decimals?: number;
  /** Refresh rate while running. Default 10. */
  fps?: number;
  /** Small caption above the number. */
  label?: string;
  /** `'sm'` inline, `'md'` stat-bar sized, `'lg'` hero. Default `'md'`. */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

function TimerDisplayImpl({
  timer,
  format = 'seconds',
  decimals,
  fps = 10,
  label,
  size = 'md',
  className,
}: TimerDisplayProps) {
  const elapsed = useElapsed(timer, fps);
  const text =
    format === 'clock'
      ? formatClock(elapsed, decimals ?? 1)
      : formatElapsed(elapsed, decimals ?? 2);

  return (
    <span
      className={['timer', `timer--${size}`, timer.running ? 'is-running' : '', className]
        .filter(Boolean)
        .join(' ')}
    >
      {label ? <span className="timer__label">{label}</span> : null}
      <span className="timer__value mono" aria-live="off">
        {text}
      </span>
    </span>
  );
}

/** Live elapsed-time readout. Re-renders itself only. */
export const TimerDisplay = memo(TimerDisplayImpl);
