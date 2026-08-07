/**
 * =============================================================================
 * High-resolution drill timer
 * =============================================================================
 *
 * `performance.now()` based, and deliberately NOT reactive on every tick: the
 * elapsed time lives in a ref and is read on demand. Only `TimerDisplay`
 * re-renders while the clock runs (at 10 fps), so a drill can hold a running
 * timer without re-rendering its prompt hundreds of times.
 *
 * ```tsx
 * const timer = useTimer();
 * // start a rep
 * timer.start();
 * // …later
 * const latencyMs = timer.stop();
 * appendRecognitionLog({ …, latencyMs });
 * ```
 *
 * The returned object's *methods* are stable for the lifetime of the component;
 * the object identity changes only when `running` flips.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** The timer handle returned by {@link useTimer}. */
export interface DrillTimer {
  /** Whether the clock is currently advancing. Reactive. */
  running: boolean;
  /** Reset to zero and start. */
  start: () => void;
  /** Continue from the accumulated time without clearing it. */
  resume: () => void;
  /** Stop and return the total elapsed ms. Stopping a stopped timer is a no-op. */
  stop: () => number;
  /** Stop and clear everything, laps included. */
  reset: () => void;
  /** Record a split. Returns the ms since the previous lap (or since start). */
  lap: () => number;
  /** Elapsed ms right now, running or not. Cheap; safe to poll. */
  getElapsedMs: () => number;
  /** The recorded splits, in order. */
  getLaps: () => number[];
  /** Notified on start/stop/reset/lap — not on every tick. */
  subscribe: (listener: () => void) => () => void;
}

/** A start/stop/lap timer backed by `performance.now()`. */
export function useTimer(): DrillTimer {
  const [running, setRunning] = useState(false);
  const state = useRef({ startedAt: 0, accumulated: 0, running: false, lastLapAt: 0 });
  const laps = useRef<number[]>([]);
  const listeners = useRef(new Set<() => void>());

  const notify = useCallback(() => {
    for (const listener of [...listeners.current]) listener();
  }, []);

  const getElapsedMs = useCallback(() => {
    const s = state.current;
    return s.running ? s.accumulated + (now() - s.startedAt) : s.accumulated;
  }, []);

  const start = useCallback(() => {
    const t = now();
    state.current = { startedAt: t, accumulated: 0, running: true, lastLapAt: t };
    laps.current = [];
    setRunning(true);
    notify();
  }, [notify]);

  const resume = useCallback(() => {
    if (state.current.running) return;
    const t = now();
    state.current.startedAt = t;
    state.current.lastLapAt = t;
    state.current.running = true;
    setRunning(true);
    notify();
  }, [notify]);

  const stop = useCallback(() => {
    const s = state.current;
    if (s.running) {
      s.accumulated += now() - s.startedAt;
      s.running = false;
      setRunning(false);
      notify();
    }
    return s.accumulated;
  }, [notify]);

  const reset = useCallback(() => {
    state.current = { startedAt: 0, accumulated: 0, running: false, lastLapAt: 0 };
    laps.current = [];
    setRunning(false);
    notify();
  }, [notify]);

  const lap = useCallback(() => {
    const t = now();
    const s = state.current;
    const since = s.running ? t - s.lastLapAt : 0;
    s.lastLapAt = t;
    laps.current = [...laps.current, since];
    notify();
    return since;
  }, [notify]);

  const getLaps = useCallback(() => laps.current.slice(), []);

  const subscribe = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  return useMemo(
    () => ({ running, start, resume, stop, reset, lap, getElapsedMs, getLaps, subscribe }),
    [running, start, resume, stop, reset, lap, getElapsedMs, getLaps, subscribe],
  );
}

/** `1370` -> `"1.37"`. Seconds, no unit suffix. */
export function formatElapsed(ms: number, decimals = 2): string {
  if (!Number.isFinite(ms)) return '–';
  return (Math.max(0, ms) / 1000).toFixed(decimals);
}

/** `95_000` -> `"1:35.0"`. Used for long memo timers. */
export function formatClock(ms: number, decimals = 1): string {
  if (!Number.isFinite(ms)) return '–';
  const total = Math.max(0, ms) / 1000;
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${m}:${s.toFixed(decimals).padStart(decimals > 0 ? decimals + 3 : 2, '0')}`;
}

/**
 * Poll a timer at ~10 fps and return the elapsed ms.
 *
 * Only the component that calls this re-renders — that is the whole point.
 * Prefer {@link TimerDisplay} unless you need the raw number.
 */
export function useElapsed(timer: DrillTimer, fps = 10): number {
  const [elapsed, setElapsed] = useState(() => timer.getElapsedMs());

  useEffect(() => {
    setElapsed(timer.getElapsedMs());
    const unsubscribe = timer.subscribe(() => setElapsed(timer.getElapsedMs()));
    if (!timer.running) return unsubscribe;
    const interval = window.setInterval(
      () => setElapsed(timer.getElapsedMs()),
      Math.max(16, Math.round(1000 / fps)),
    );
    return () => {
      window.clearInterval(interval);
      unsubscribe();
    };
  }, [timer, fps]);

  return elapsed;
}
