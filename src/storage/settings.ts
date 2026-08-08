/**
 * Global settings store.
 *
 * Reads are always merged over {@link DEFAULT_SETTINGS}, so a store written by
 * an older build (or a hand-edited one) can never produce `undefined` fields.
 */

import { useMemo } from 'react';
import type { Settings, SpeedLadder, WeakCriteria } from './types';
import { clearStore, getStore, setStore, useStore } from './storage';

/** The shipped defaults. Also the fallback for any missing field. */
export const DEFAULT_SETTINGS: Settings = {
  cornerBuffer: 'A',
  edgeBuffer: 'B',
  retentionDelaySec: 20,
  // The typed benchmark, not a mental one: median under 1.0s with very few
  // derivations. See `analytics/benchmarks`.
  recognitionTargetMs: 1000,
  keyboardFloorMs: null,
  keyboardFloorAt: null,
  pairTargetMs: 1000,
  memoTargetSec: 60,
  weakCriteria: {
    recentWindow: 20,
    maxAvgLatencyMs: 1000,
    minAccuracy: 0.9,
    relative: true,
    weakestFraction: 0.25,
  },
  speedLadder: {
    level: 1,
    streak: 0,
  },
  revealTraceAfter: true,
  debugMode: false,
};

/**
 * A partial update. Nested objects (`weakCriteria`, `speedLadder`) are merged
 * field by field, so `updateSettings({ weakCriteria: { minAccuracy: 0.8 } })`
 * leaves the other criteria alone.
 */
export type SettingsPatch = Partial<Omit<Settings, 'weakCriteria' | 'speedLadder'>> & {
  weakCriteria?: Partial<WeakCriteria>;
  speedLadder?: Partial<SpeedLadder>;
};

function merge(stored: Partial<Settings> | null | undefined): Settings {
  const s = stored ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    weakCriteria: { ...DEFAULT_SETTINGS.weakCriteria, ...(s.weakCriteria ?? {}) },
    speedLadder: { ...DEFAULT_SETTINGS.speedLadder, ...(s.speedLadder ?? {}) },
  };
}

/** Current settings, with defaults filled in. Never throws. */
export function getSettings(): Settings {
  return merge(getStore<Partial<Settings>>('settings', DEFAULT_SETTINGS));
}

/** Apply a partial update (nested objects merge). Returns the new settings. */
export function updateSettings(patch: SettingsPatch): Settings {
  const current = getSettings();
  const next: Settings = {
    ...current,
    ...patch,
    weakCriteria: { ...current.weakCriteria, ...(patch.weakCriteria ?? {}) },
    speedLadder: { ...current.speedLadder, ...(patch.speedLadder ?? {}) },
  };
  setStore('settings', next);
  return next;
}

/** Restore every setting to its default. */
export function resetSettings(): void {
  clearStore('settings');
}

/**
 * Live settings. Re-renders whenever any component calls `updateSettings`.
 * The returned object is referentially stable between writes, so it is safe in
 * dependency arrays.
 *
 * ```tsx
 * const settings = useSettings();
 * updateSettings({ debugMode: !settings.debugMode });
 * ```
 */
export function useSettings(): Settings {
  const stored = useStore<Partial<Settings>>('settings', DEFAULT_SETTINGS);
  return useMemo(() => merge(stored), [stored]);
}
