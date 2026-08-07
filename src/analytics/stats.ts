/**
 * =============================================================================
 * Statistics utilities
 * =============================================================================
 *
 * All pure — no storage, no React, no side effects. Every function tolerates
 * empty input and never throws, because they run inside render.
 *
 * Latency conventions:
 * - "mean/median" are over ALL attempts for that item.
 * - "recent" is over the last `recentWindow` attempts (default 20), which is
 *   what weakness detection judges on: what you are bad at *now*.
 * - Ungraded reps (`correct === null`, used by self-acknowledged pair drills)
 *   count towards latency but not towards accuracy.
 */

import type { PieceType, RNG, SpeffzLetter } from '../cube';
import type {
  PairAssociation,
  PairLog,
  RecognitionLog,
  RecognitionMode,
  WeakCriteria,
} from '../storage/types';

// ---------------------------------------------------------------------------
// Basic aggregates
// ---------------------------------------------------------------------------

/** Arithmetic mean. Empty input -> 0. */
export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** Median (average of the middle two for even lengths). Empty input -> 0. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Linear-interpolated percentile. `p` is a fraction in [0, 1]
 * (`percentile(xs, 0.5) === median(xs)`). Empty input -> 0.
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const clamped = Math.min(1, Math.max(0, p));
  const sorted = [...values].sort((a, b) => a - b);
  const pos = clamped * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Standard deviation (population). Empty input -> 0. */
export function stdev(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
}

/** Fraction of graded reps that were correct. No graded reps -> 1. */
export function accuracyOf(reps: readonly { correct: boolean | null }[]): number {
  const graded = reps.filter((r) => r.correct !== null);
  if (graded.length === 0) return 1;
  return graded.filter((r) => r.correct === true).length / graded.length;
}

/** The last `n` items of an array (or all of them when `n` exceeds the length). */
export function tail<T>(items: readonly T[], n: number): T[] {
  if (n <= 0) return [];
  return items.slice(Math.max(0, items.length - n));
}

// ---------------------------------------------------------------------------
// Per-letter statistics
// ---------------------------------------------------------------------------

/** Aggregate performance for a single Speffz letter. */
export interface LetterStats {
  /** Total attempts on this letter. */
  count: number;
  /** Accuracy over all graded attempts, 0..1. */
  accuracy: number;
  /** Mean latency over all attempts, in ms. */
  meanMs: number;
  /** Median latency over all attempts, in ms. */
  medianMs: number;
  /** Mean latency over the last `recentWindow` attempts, in ms. */
  recentMeanMs: number;
  /** How many of the last `recentWindow` attempts were wrong. */
  recentMisses: number;
  /** How many attempts the "recent" numbers are based on. */
  recentCount: number;
  /** Accuracy over the last `recentWindow` graded attempts, 0..1. */
  recentAccuracy: number;
  /** Latency of the most recent attempt, in ms (0 when there are none). */
  lastMs: number;
}

/** Filters and window size for {@link perLetterStats}. */
export interface PerLetterOptions {
  /** Only count reps on this piece type. */
  pieceType?: PieceType;
  /** Only count reps from this drill. */
  mode?: RecognitionMode;
  /** How many trailing attempts the `recent*` fields cover. Default 20. */
  recentWindow?: number;
}

const EMPTY_LETTER_STATS: LetterStats = {
  count: 0,
  accuracy: 1,
  meanMs: 0,
  medianMs: 0,
  recentMeanMs: 0,
  recentMisses: 0,
  recentCount: 0,
  recentAccuracy: 1,
  lastMs: 0,
};

/** Zeroed stats, for letters that have never been drilled. */
export function emptyLetterStats(): LetterStats {
  return { ...EMPTY_LETTER_STATS };
}

/**
 * Group recognition logs by letter and aggregate.
 *
 * Logs are assumed to be in chronological order (which is how the log stores
 * keep them); "recent" means the tail of that order.
 *
 * Letters with no matching reps are absent from the map — use
 * `stats.get(letter) ?? emptyLetterStats()` if you need a total.
 */
export function perLetterStats(
  logs: readonly RecognitionLog[],
  options: PerLetterOptions = {},
): Map<SpeffzLetter, LetterStats> {
  const { pieceType, mode, recentWindow = 20 } = options;

  const grouped = new Map<SpeffzLetter, RecognitionLog[]>();
  for (const log of logs) {
    if (pieceType && log.pieceType !== pieceType) continue;
    if (mode && log.mode !== mode) continue;
    const list = grouped.get(log.letter);
    if (list) list.push(log);
    else grouped.set(log.letter, [log]);
  }

  const out = new Map<SpeffzLetter, LetterStats>();
  for (const [letter, reps] of grouped) {
    const latencies = reps.map((r) => r.latencyMs);
    const recent = tail(reps, recentWindow);
    const recentLatencies = recent.map((r) => r.latencyMs);
    out.set(letter, {
      count: reps.length,
      accuracy: accuracyOf(reps),
      meanMs: mean(latencies),
      medianMs: median(latencies),
      recentMeanMs: mean(recentLatencies),
      recentMisses: recent.filter((r) => r.correct === false).length,
      recentCount: recent.length,
      recentAccuracy: accuracyOf(recent),
      lastMs: latencies[latencies.length - 1] ?? 0,
    });
  }
  return out;
}

/**
 * Which letters are weak: recent accuracy below `minAccuracy`, OR recent mean
 * latency above `maxAvgLatencyMs`. Letters with no reps are never weak (you
 * cannot be bad at something you have not tried); use `minAttempts` to require
 * a bit of evidence before judging.
 *
 * Returned worst-first: failures before slowness, then by latency.
 */
export function weakLetters(
  stats: Map<SpeffzLetter, LetterStats>,
  criteria: WeakCriteria,
  minAttempts = 1,
): SpeffzLetter[] {
  const weak: { letter: SpeffzLetter; s: LetterStats }[] = [];
  for (const [letter, s] of stats) {
    if (s.count < minAttempts || s.recentCount === 0) continue;
    const inaccurate = s.recentAccuracy < criteria.minAccuracy;
    const slow = s.recentMeanMs > criteria.maxAvgLatencyMs;
    if (inaccurate || slow) weak.push({ letter, s });
  }
  weak.sort((a, b) => {
    if (a.s.recentAccuracy !== b.s.recentAccuracy) return a.s.recentAccuracy - b.s.recentAccuracy;
    return b.s.recentMeanMs - a.s.recentMeanMs;
  });
  return weak.map((w) => w.letter);
}

/** Convenience: `perLetterStats` + `weakLetters` in one call. */
export function weakLettersFromLogs(
  logs: readonly RecognitionLog[],
  criteria: WeakCriteria,
  options: Omit<PerLetterOptions, 'recentWindow'> = {},
  minAttempts = 1,
): SpeffzLetter[] {
  const stats = perLetterStats(logs, { ...options, recentWindow: criteria.recentWindow });
  return weakLetters(stats, criteria, minAttempts);
}

// ---------------------------------------------------------------------------
// Per-pair statistics
// ---------------------------------------------------------------------------

/** Aggregate performance for a single letter pair. */
export interface PairStats {
  count: number;
  accuracy: number;
  meanMs: number;
  medianMs: number;
  recentMeanMs: number;
  recentMisses: number;
  recentCount: number;
  recentAccuracy: number;
  /** True when the most recent rep reported an association in the dictionary. */
  hadAssociation: boolean;
}

/** Filters and window size for {@link perPairStats}. */
export interface PerPairOptions {
  /** Only count reps from this drill direction. */
  direction?: PairLog['direction'];
  /** How many trailing attempts the `recent*` fields cover. Default 20. */
  recentWindow?: number;
}

/** Group pair logs by pair and aggregate. Logs are assumed chronological. */
export function perPairStats(
  logs: readonly PairLog[],
  options: PerPairOptions = {},
): Map<string, PairStats> {
  const { direction, recentWindow = 20 } = options;

  const grouped = new Map<string, PairLog[]>();
  for (const log of logs) {
    if (direction && log.direction !== direction) continue;
    const list = grouped.get(log.pair);
    if (list) list.push(log);
    else grouped.set(log.pair, [log]);
  }

  const out = new Map<string, PairStats>();
  for (const [pair, reps] of grouped) {
    const latencies = reps.map((r) => r.latencyMs);
    const recent = tail(reps, recentWindow);
    out.set(pair, {
      count: reps.length,
      accuracy: accuracyOf(reps),
      meanMs: mean(latencies),
      medianMs: median(latencies),
      recentMeanMs: mean(recent.map((r) => r.latencyMs)),
      recentMisses: recent.filter((r) => r.correct === false).length,
      recentCount: recent.length,
      recentAccuracy: accuracyOf(recent),
      hadAssociation: reps[reps.length - 1]?.hadAssociation ?? false,
    });
  }
  return out;
}

/**
 * Which pairs are weak.
 *
 * A drilled pair is weak when its recent accuracy is below `minAccuracy`, its
 * recent mean latency is above `maxAvgLatencyMs`, or it has no word in the
 * dictionary at all (an unassigned pair is the weakest kind of weak).
 *
 * Returned worst-first. Only pairs that appear in `pairLogs` are considered —
 * pass the dictionary so missing associations can be spotted.
 */
export function weakPairsFromLogs(
  pairLogs: readonly PairLog[],
  dictionary: Readonly<Record<string, PairAssociation>>,
  criteria: WeakCriteria,
  minAttempts = 1,
): string[] {
  const stats = perPairStats(pairLogs, { recentWindow: criteria.recentWindow });
  const scored: { pair: string; s: PairStats; missing: boolean }[] = [];
  for (const [pair, s] of stats) {
    if (s.count < minAttempts || s.recentCount === 0) continue;
    const entry = dictionary[pair];
    const missing = !entry || entry.word.trim().length === 0;
    const inaccurate = s.recentAccuracy < criteria.minAccuracy;
    const slow = s.recentMeanMs > criteria.maxAvgLatencyMs;
    if (missing || inaccurate || slow) scored.push({ pair, s, missing });
  }
  scored.sort((a, b) => {
    if (a.missing !== b.missing) return a.missing ? -1 : 1;
    if (a.s.recentAccuracy !== b.s.recentAccuracy) return a.s.recentAccuracy - b.s.recentAccuracy;
    return b.s.recentMeanMs - a.s.recentMeanMs;
  });
  return scored.map((x) => x.pair);
}

// ---------------------------------------------------------------------------
// Weighted sampling
// ---------------------------------------------------------------------------

/**
 * Pick one item with probability proportional to its weight.
 *
 * Negative weights are treated as 0. When every weight is 0 (or the arrays are
 * mismatched), falls back to a uniform pick. Throws only on an empty list.
 *
 * ```ts
 * // 3x more likely to draw a weak letter
 * const letter = weightedPick(letters, letters.map(l => weak.has(l) ? 3 : 1));
 * ```
 */
export function weightedPick<T>(
  items: readonly T[],
  weights: readonly number[],
  rng: RNG = Math.random,
): T {
  if (items.length === 0) throw new Error('weightedPick: no items');
  const usable = weights.length === items.length;
  let total = 0;
  const safe = items.map((_, i) => {
    const w = usable ? weights[i] : 1;
    const v = Number.isFinite(w) && w > 0 ? w : 0;
    total += v;
    return v;
  });
  if (total <= 0) return items[Math.floor(rng() * items.length) % items.length];
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= safe[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}

/**
 * Weights for weak-biased sampling: `weakWeight` for anything in `weak`, 1
 * otherwise. Pair with {@link weightedPick}.
 */
export function weakWeights<T>(
  items: readonly T[],
  weak: readonly T[] | ReadonlySet<T>,
  weakWeight = 3,
): number[] {
  const set = weak instanceof Set ? weak : new Set(weak as readonly T[]);
  return items.map((item) => (set.has(item) ? weakWeight : 1));
}

// ---------------------------------------------------------------------------
// Time series
// ---------------------------------------------------------------------------

/** One point of a {@link movingSeries}. */
export interface SeriesPoint {
  /** `'0'`, `'1'`, … for attempt buckets; `'2026-08-07'` for day buckets. */
  key: string;
  /** Position in the series, 0-based. */
  index: number;
  /** Mean of the values that fell in this bucket. */
  value: number;
  /** How many records contributed. Always 1 for `'attempt'`. */
  count: number;
}

/**
 * Turn a log store into a chartable series.
 *
 * - `'attempt'` — one point per record, in order (raw values).
 * - `'day'`     — one point per local calendar day that has records, averaged,
 *                 chronological. Days with no records are skipped.
 *
 * `valueFn` may return `null`/`undefined` to exclude a record.
 */
export function movingSeries<T extends { timestamp: string }>(
  logs: readonly T[],
  valueFn: (log: T) => number | null | undefined,
  bucket: 'attempt' | 'day' = 'attempt',
): SeriesPoint[] {
  if (bucket === 'attempt') {
    const out: SeriesPoint[] = [];
    for (const log of logs) {
      const v = valueFn(log);
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      out.push({ key: String(out.length), index: out.length, value: v, count: 1 });
    }
    return out;
  }

  const byDay = new Map<string, number[]>();
  for (const log of logs) {
    const v = valueFn(log);
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    const key = localDayKey(log.timestamp);
    if (!key) continue;
    const list = byDay.get(key);
    if (list) list.push(v);
    else byDay.set(key, [v]);
  }
  return [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, values], index) => ({ key, index, value: mean(values), count: values.length }));
}

/** `YYYY-MM-DD` in local time, or `''` for an unparseable timestamp. */
export function localDayKey(timestamp: string): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Trailing moving average over a numeric series. Window sizes below 2 return a
 * copy of the input. Useful for smoothing a {@link Sparkline}.
 */
export function movingAverage(values: readonly number[], window: number): number[] {
  if (window < 2) return [...values];
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    out.push(mean(values.slice(Math.max(0, i - window + 1), i + 1)));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** `1370` -> `"1.37s"`. Sub-second values keep two decimals too. */
export function formatMs(ms: number, decimals = 2): string {
  if (!Number.isFinite(ms)) return '–';
  return `${(ms / 1000).toFixed(decimals)}s`;
}

/** `0.823` -> `"82%"`. */
export function formatPercent(fraction: number, decimals = 0): string {
  if (!Number.isFinite(fraction)) return '–';
  return `${(fraction * 100).toFixed(decimals)}%`;
}

/** `95` -> `"1:35"`, `9` -> `"0:09"`. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '–';
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
