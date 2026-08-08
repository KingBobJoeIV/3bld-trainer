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
 * - Weakness is judged against {@link weakCutoffs}, which in relative mode are
 *   derived from the rest of the population — "weak" means weak *for you as
 *   you are today*, not weak against a target you have yet to reach.
 * - Ungraded reps (`correct === null`) count towards latency but not towards
 *   accuracy. Self-acknowledged drills still grade: Rapid's "I had it" is a
 *   `true` and its "I don't" is a `false`, so its accuracy is a recall rate.
 * - Pair reps with `hadAssociation === false` count towards nothing but the
 *   encounter record — see {@link isTimedPairRep}.
 */

import type { PieceType, RNG, SpeffzLetter } from '../cube';
import type {
  PairAssociation,
  PairLog,
  RecognitionLog,
  RecognitionMode,
  WeakCriteria,
  WeakThresholds,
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

/**
 * Whether a pair rep's latency means anything.
 *
 * A pair with no word in the dictionary has nothing to retrieve, so the drills
 * do not clock it — they file the encounter with a zero latency so the pair
 * still shows up on the dictionary's to-do list. Counting those zeros (or, in
 * logs written before the drills stopped timing them, the seconds spent
 * realising there was nothing to recall) would make a pair look artificially
 * fast or artificially weak the moment a word is finally written for it. Every
 * latency aggregate over pair logs filters through this.
 */
export function isTimedPairRep(rep: { hadAssociation: boolean }): boolean {
  return rep.hadAssociation;
}

/** The last `n` items of an array (or all of them when `n` exceeds the length). */
export function tail<T>(items: readonly T[], n: number): T[] {
  if (n <= 0) return [];
  return items.slice(Math.max(0, items.length - n));
}

// ---------------------------------------------------------------------------
// Weakness cutoffs
// ---------------------------------------------------------------------------

/** The bits of an item's stats that weakness is judged on. */
export interface WeakSample {
  /** Mean latency over the recent window, in ms. */
  recentMeanMs: number;
  /** Accuracy over the recent window, 0..1. */
  recentAccuracy: number;
}

/** The thresholds actually applied to one population, plus how they got there. */
export interface WeakCutoffs extends WeakThresholds {
  /** True when the population — not the configured targets — set a cutoff. */
  adjusted: boolean;
  /** How many items the cutoffs were derived from. */
  sampleSize: number;
}

/** Below this many items a percentile means nothing, so we stay absolute. */
export const MIN_RELATIVE_SAMPLE = 4;

/** Relative mode never aims at more than this share of the population. */
const MAX_WEAKEST_FRACTION = 0.9;

/**
 * The thresholds to judge one population of items against.
 *
 * Absolute mode (or too little data) gives back exactly the configured
 * targets. Relative mode pulls each cutoff towards the population, so that
 * roughly the worst `weakestFraction` of items are flagged:
 *
 *     latency  cutoff = max(target, p(1 − weakestFraction) of recent means)
 *     accuracy cutoff = min(floor,  p(weakestFraction) of recent accuracies)
 *
 * The `max`/`min` make relative mode strictly one-sided: a cutoff can only
 * ever move to be *laxer* than the configured one, never stricter. So an item
 * already meeting your targets is never called weak merely because its
 * neighbours are faster — but when the whole population is off target, only
 * its worst slice is flagged instead of every last item.
 *
 * The population is whatever peer group the caller passes: corner letters are
 * judged against corner letters, pairs against pairs.
 */
export function weakCutoffs(
  samples: readonly WeakSample[],
  criteria: WeakCriteria,
): WeakCutoffs {
  const fraction = Math.min(MAX_WEAKEST_FRACTION, Math.max(0, criteria.weakestFraction));
  const base: WeakCutoffs = {
    maxAvgLatencyMs: criteria.maxAvgLatencyMs,
    minAccuracy: criteria.minAccuracy,
    adjusted: false,
    sampleSize: samples.length,
  };
  if (!criteria.relative || fraction <= 0 || samples.length < MIN_RELATIVE_SAMPLE) return base;

  const latency = percentile(
    samples.map((s) => s.recentMeanMs),
    1 - fraction,
  );
  const accuracy = percentile(
    samples.map((s) => s.recentAccuracy),
    fraction,
  );
  const maxAvgLatencyMs = Math.max(criteria.maxAvgLatencyMs, latency);
  const minAccuracy = Math.min(criteria.minAccuracy, accuracy);
  return {
    maxAvgLatencyMs,
    minAccuracy,
    adjusted:
      maxAvgLatencyMs !== criteria.maxAvgLatencyMs || minAccuracy !== criteria.minAccuracy,
    sampleSize: samples.length,
  };
}

/** The weakness test itself: too slow, or too inaccurate, for these cutoffs. */
export function isWeakSample(sample: WeakSample, cutoffs: WeakThresholds): boolean {
  return (
    sample.recentAccuracy < cutoffs.minAccuracy || sample.recentMeanMs > cutoffs.maxAvgLatencyMs
  );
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
  /** 90th-percentile latency over all attempts, in ms — the bad-case rep. */
  p90Ms: number;
  /** Mean latency over the last `recentWindow` attempts, in ms. */
  recentMeanMs: number;
  /** Median latency over the last `recentWindow` attempts, in ms. */
  recentMedianMs: number;
  /** 90th-percentile latency over the last `recentWindow` attempts, in ms. */
  recentP90Ms: number;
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
  p90Ms: 0,
  recentMeanMs: 0,
  recentMedianMs: 0,
  recentP90Ms: 0,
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
      p90Ms: percentile(latencies, 0.9),
      recentMeanMs: mean(recentLatencies),
      recentMedianMs: median(recentLatencies),
      recentP90Ms: percentile(recentLatencies, 0.9),
      recentMisses: recent.filter((r) => r.correct === false).length,
      recentCount: recent.length,
      recentAccuracy: accuracyOf(recent),
      lastMs: latencies[latencies.length - 1] ?? 0,
    });
  }
  return out;
}

/** Weak letters plus the cutoffs they were judged against. */
export interface WeakLetterReport {
  /** Worst-first: failures before slowness, then by latency. */
  letters: SpeffzLetter[];
  /** The thresholds actually applied — see {@link weakCutoffs}. */
  cutoffs: WeakCutoffs;
}

/**
 * Which letters are weak, and why.
 *
 * A letter is weak when its recent accuracy is below the accuracy cutoff, or
 * its recent mean latency above the latency cutoff. Those cutoffs come from
 * {@link weakCutoffs}: your configured targets in absolute mode, or targets
 * relaxed towards your current times in relative mode, so that a population
 * that is uniformly off target yields its worst slice rather than all of it.
 *
 * Letters with no reps are never weak (you cannot be bad at something you have
 * not tried); use `minAttempts` to require a bit of evidence before judging.
 * Only letters that clear `minAttempts` count towards the cutoffs either — the
 * peer group is the letters actually being judged.
 */
export function weakLetterReport(
  stats: Map<SpeffzLetter, LetterStats>,
  criteria: WeakCriteria,
  minAttempts = 1,
): WeakLetterReport {
  const eligible: { letter: SpeffzLetter; s: LetterStats }[] = [];
  for (const [letter, s] of stats) {
    if (s.count < minAttempts || s.recentCount === 0) continue;
    eligible.push({ letter, s });
  }

  const cutoffs = weakCutoffs(
    eligible.map((e) => e.s),
    criteria,
  );
  const weak = eligible.filter((e) => isWeakSample(e.s, cutoffs));
  weak.sort((a, b) => {
    if (a.s.recentAccuracy !== b.s.recentAccuracy) return a.s.recentAccuracy - b.s.recentAccuracy;
    return b.s.recentMeanMs - a.s.recentMeanMs;
  });
  return { letters: weak.map((w) => w.letter), cutoffs };
}

/** {@link weakLetterReport} when only the letters are wanted. */
export function weakLetters(
  stats: Map<SpeffzLetter, LetterStats>,
  criteria: WeakCriteria,
  minAttempts = 1,
): SpeffzLetter[] {
  return weakLetterReport(stats, criteria, minAttempts).letters;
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

/**
 * Aggregate performance for a single letter pair.
 *
 * Every `*Ms` field is computed over the *timed* reps only (see
 * {@link isTimedPairRep}); `count`/`recentCount` still count every rep, so a
 * pair met but never encoded is visible without its zero latencies dragging the
 * numbers. Check `timedCount` before trusting a latency: `0` there means the
 * latency fields are `0` for want of evidence, not because the pair is fast.
 */
export interface PairStats {
  count: number;
  accuracy: number;
  meanMs: number;
  medianMs: number;
  /** 90th-percentile latency over all timed attempts, in ms. */
  p90Ms: number;
  recentMeanMs: number;
  /** Median latency over the timed part of the last `recentWindow` attempts. */
  recentMedianMs: number;
  /** 90th-percentile latency over the timed part of the recent window, in ms. */
  recentP90Ms: number;
  recentMisses: number;
  recentCount: number;
  recentAccuracy: number;
  /** Attempts the latency fields are based on — reps on an encoded pair. */
  timedCount: number;
  /** Timed attempts inside the recent window; 0 means `recent*Ms` say nothing. */
  recentTimedCount: number;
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
    const latencies = reps.filter(isTimedPairRep).map((r) => r.latencyMs);
    const recent = tail(reps, recentWindow);
    const recentLatencies = recent.filter(isTimedPairRep).map((r) => r.latencyMs);
    out.set(pair, {
      count: reps.length,
      accuracy: accuracyOf(reps),
      meanMs: mean(latencies),
      medianMs: median(latencies),
      p90Ms: percentile(latencies, 0.9),
      recentMeanMs: mean(recentLatencies),
      recentMedianMs: median(recentLatencies),
      recentP90Ms: percentile(recentLatencies, 0.9),
      recentMisses: recent.filter((r) => r.correct === false).length,
      recentCount: recent.length,
      recentAccuracy: accuracyOf(recent),
      timedCount: latencies.length,
      recentTimedCount: recentLatencies.length,
      hadAssociation: reps[reps.length - 1]?.hadAssociation ?? false,
    });
  }
  return out;
}

/**
 * Which pairs are weak.
 *
 * A drilled pair is weak when its recent accuracy or latency crosses the
 * cutoffs from {@link weakCutoffs} (which in relative mode are derived from
 * your other pairs), or when it has no word in the dictionary at all — an
 * unassigned pair is the weakest kind of weak, whatever the numbers say.
 *
 * A pair with no *timed* rep in its recent window (see {@link isTimedPairRep})
 * is judged on accuracy alone, and is kept out of the relative cutoff
 * population entirely: it has no latency to be slow with, and letting its zero
 * in would drag the cutoff down onto pairs that are doing fine.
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
  const eligible: { pair: string; s: PairStats }[] = [];
  for (const [pair, s] of stats) {
    if (s.count < minAttempts || s.recentCount === 0) continue;
    eligible.push({ pair, s });
  }

  const cutoffs = weakCutoffs(
    eligible.filter((e) => e.s.recentTimedCount > 0).map((e) => e.s),
    criteria,
  );
  const scored: { pair: string; s: PairStats; missing: boolean }[] = [];
  for (const { pair, s } of eligible) {
    const entry = dictionary[pair];
    const missing = !entry || entry.word.trim().length === 0;
    const slowOrWrong =
      s.recentTimedCount > 0
        ? isWeakSample(s, cutoffs)
        : s.recentAccuracy < cutoffs.minAccuracy;
    if (missing || slowOrWrong) scored.push({ pair, s, missing });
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

/** Where a series is now versus where it was, from {@link compareWindows}. */
export interface WindowTrend {
  /** Mean of the last `window` values. */
  recent: number;
  /** Mean of the `window` values before those. */
  previous: number;
  /** `recent − previous`. Negative means the values are falling. */
  delta: number;
  /** True when there was a previous window to compare against at all. */
  comparable: boolean;
}

/**
 * Compare the last `window` values against the `window` before them — "is this
 * letter getting faster?", answered without a chart.
 *
 * With nothing to compare against, `previous` mirrors `recent` and `delta` is
 * 0, so callers can render the numbers unconditionally and use `comparable` to
 * decide whether the delta means anything.
 */
export function compareWindows(values: readonly number[], window: number): WindowTrend {
  const size = Math.max(1, Math.floor(window));
  const recentValues = tail(values, size);
  const previousValues = tail(values.slice(0, Math.max(0, values.length - size)), size);
  const recent = mean(recentValues);
  if (previousValues.length === 0) {
    return { recent, previous: recent, delta: 0, comparable: false };
  }
  const previous = mean(previousValues);
  return { recent, previous, delta: recent - previous, comparable: true };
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
