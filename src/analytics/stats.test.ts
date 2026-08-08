import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../cube';
import type { PairAssociation, PairLog, RecognitionLog, WeakCriteria } from '../storage/types';
import {
  accuracyOf,
  compareWindows,
  emptyLetterStats,
  formatDuration,
  formatMs,
  formatPercent,
  localDayKey,
  mean,
  median,
  movingAverage,
  movingSeries,
  percentile,
  perLetterStats,
  perPairStats,
  stdev,
  tail,
  weakCutoffs,
  weakLetterReport,
  weakLetters,
  weakLettersFromLogs,
  weakPairsFromLogs,
  weakWeights,
  weightedPick,
} from './stats';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Fixed thresholds — the relative-mode tests opt in explicitly. */
const CRITERIA: WeakCriteria = {
  recentWindow: 20,
  maxAvgLatencyMs: 1000,
  minAccuracy: 0.9,
  relative: false,
  weakestFraction: 0.25,
};

/** Same thresholds, judged against the population. */
const RELATIVE: WeakCriteria = { ...CRITERIA, relative: true };

let clock = 0;
function ts(): string {
  clock += 1000;
  return new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + clock).toISOString();
}

function rec(
  letter: RecognitionLog['letter'],
  latencyMs: number,
  correct: boolean,
  overrides: Partial<RecognitionLog> = {},
): RecognitionLog {
  return {
    id: `r${clock}`,
    timestamp: ts(),
    mode: 'sticker-recognition',
    pieceType: 'corner',
    letter,
    latencyMs,
    correct,
    ...overrides,
  };
}

function pair(
  p: string,
  latencyMs: number,
  correct: boolean | null,
  overrides: Partial<PairLog> = {},
): PairLog {
  return {
    id: `p${clock}`,
    timestamp: ts(),
    pair: p,
    direction: 'pair-to-word',
    latencyMs,
    correct,
    hadAssociation: true,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Basic aggregates
// ---------------------------------------------------------------------------

describe('mean / median / percentile', () => {
  it('handles empty input without throwing', () => {
    expect(mean([])).toBe(0);
    expect(median([])).toBe(0);
    expect(percentile([], 0.5)).toBe(0);
    expect(stdev([])).toBe(0);
  });

  it('computes the mean', () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(mean([7])).toBe(7);
  });

  it('computes the median for odd and even lengths', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('does not mutate its input', () => {
    const xs = [3, 1, 2];
    median(xs);
    percentile(xs, 0.9);
    expect(xs).toEqual([3, 1, 2]);
  });

  it('interpolates percentiles and matches the median at p=0.5', () => {
    const xs = [1, 2, 3, 4, 5];
    expect(percentile(xs, 0)).toBe(1);
    expect(percentile(xs, 1)).toBe(5);
    expect(percentile(xs, 0.5)).toBe(median(xs));
    expect(percentile([0, 10], 0.25)).toBe(2.5);
  });

  it('clamps out-of-range percentiles', () => {
    expect(percentile([1, 2, 3], -5)).toBe(1);
    expect(percentile([1, 2, 3], 5)).toBe(3);
  });

  it('computes the population standard deviation', () => {
    expect(stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBe(2);
  });
});

describe('accuracyOf', () => {
  it('ignores ungraded reps', () => {
    expect(accuracyOf([{ correct: true }, { correct: null }, { correct: false }])).toBe(0.5);
  });

  it('returns 1 when there is nothing graded', () => {
    expect(accuracyOf([])).toBe(1);
    expect(accuracyOf([{ correct: null }])).toBe(1);
  });
});

describe('tail', () => {
  it('takes the last n items', () => {
    expect(tail([1, 2, 3, 4], 2)).toEqual([3, 4]);
    expect(tail([1, 2], 10)).toEqual([1, 2]);
    expect(tail([1, 2], 0)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// perLetterStats
// ---------------------------------------------------------------------------

describe('perLetterStats', () => {
  it('returns an empty map for no logs', () => {
    expect(perLetterStats([]).size).toBe(0);
  });

  it('aggregates count, accuracy and latencies per letter', () => {
    const logs = [
      rec('A', 400, true),
      rec('A', 600, true),
      rec('A', 800, false),
      rec('N', 1500, true),
    ];
    const stats = perLetterStats(logs);
    expect(stats.size).toBe(2);

    const a = stats.get('A')!;
    expect(a.count).toBe(3);
    expect(a.accuracy).toBeCloseTo(2 / 3);
    expect(a.meanMs).toBe(600);
    expect(a.medianMs).toBe(600);
    expect(a.lastMs).toBe(800);

    const n = stats.get('N')!;
    expect(n.count).toBe(1);
    expect(n.accuracy).toBe(1);
    expect(n.meanMs).toBe(1500);
  });

  it('filters by pieceType and mode', () => {
    const logs = [
      rec('A', 100, true, { pieceType: 'corner' }),
      rec('A', 900, true, { pieceType: 'edge' }),
      rec('A', 500, true, { mode: 'reverse-recognition' }),
    ];
    expect(perLetterStats(logs, { pieceType: 'edge' }).get('A')!.count).toBe(1);
    expect(perLetterStats(logs, { mode: 'reverse-recognition' }).get('A')!.count).toBe(1);
    expect(perLetterStats(logs, { mode: 'sticker-recognition' }).get('A')!.count).toBe(2);
  });

  it('restricts the recent fields to the trailing window', () => {
    const logs = [
      rec('K', 3000, false),
      rec('K', 3000, false),
      rec('K', 200, true),
      rec('K', 400, true),
    ];
    const stats = perLetterStats(logs, { recentWindow: 2 }).get('K')!;
    expect(stats.count).toBe(4);
    expect(stats.meanMs).toBe(1650);
    expect(stats.recentCount).toBe(2);
    expect(stats.recentMeanMs).toBe(300);
    expect(stats.recentMisses).toBe(0);
    expect(stats.recentAccuracy).toBe(1);
    expect(stats.accuracy).toBe(0.5);
  });

  it('reports median and p90 over both lifetime and the recent window', () => {
    // 1..10 hundred-ms reps, then a 5s stall.
    const logs = [
      ...Array.from({ length: 10 }, (_, i) => rec('J', (i + 1) * 100, true)),
      rec('J', 5000, true),
    ];
    const all = perLetterStats(logs, { recentWindow: 20 }).get('J')!;
    expect(all.medianMs).toBe(600);
    expect(all.p90Ms).toBe(1000);
    expect(all.meanMs).toBeGreaterThan(all.medianMs); // the stall drags the mean

    const recent = perLetterStats(logs, { recentWindow: 4 }).get('J')!;
    expect(recent.recentMedianMs).toBe(950);
    expect(recent.recentP90Ms).toBeCloseTo(3800);
  });

  it('counts recent misses', () => {
    const stats = perLetterStats([rec('D', 500, false), rec('D', 500, true)]).get('D')!;
    expect(stats.recentMisses).toBe(1);
    expect(stats.recentAccuracy).toBe(0.5);
  });

  it('exposes a zeroed record for untouched letters', () => {
    const empty = emptyLetterStats();
    expect(empty.count).toBe(0);
    expect(empty.accuracy).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// weakCutoffs
// ---------------------------------------------------------------------------

describe('weakCutoffs', () => {
  const sample = (recentMeanMs: number, recentAccuracy = 1) => ({ recentMeanMs, recentAccuracy });
  /** Eight letters, every one of them well over the 1.0s ceiling. */
  const allSlow = [1200, 1400, 1600, 1800, 2000, 2200, 2400, 2600].map((ms) => sample(ms));

  it('hands back the configured thresholds in absolute mode', () => {
    const cutoffs = weakCutoffs(allSlow, CRITERIA);
    expect(cutoffs.maxAvgLatencyMs).toBe(1000);
    expect(cutoffs.minAccuracy).toBe(0.9);
    expect(cutoffs.adjusted).toBe(false);
  });

  it('raises the latency cutoff to the population percentile in relative mode', () => {
    const cutoffs = weakCutoffs(allSlow, RELATIVE);
    // p75 of the eight means, so the slowest quarter is above it.
    expect(cutoffs.maxAvgLatencyMs).toBe(2250);
    expect(cutoffs.adjusted).toBe(true);
    expect(allSlow.filter((s) => s.recentMeanMs > cutoffs.maxAvgLatencyMs)).toHaveLength(2);
  });

  it('tracks the target: a faster population gets a lower cutoff', () => {
    const faster = allSlow.map((s) => sample(s.recentMeanMs / 2));
    expect(weakCutoffs(faster, RELATIVE).maxAvgLatencyMs).toBe(1125);
  });

  it('is one-sided — it never tightens past the configured thresholds', () => {
    const mostlyFast = [300, 300, 300, 300, 300, 300, 300, 1500].map((ms) => sample(ms));
    const cutoffs = weakCutoffs(mostlyFast, RELATIVE);
    expect(cutoffs.maxAvgLatencyMs).toBe(1000);
    expect(cutoffs.minAccuracy).toBe(0.9);
    expect(cutoffs.adjusted).toBe(false);
  });

  it('lowers the accuracy floor when the whole population misses it', () => {
    const misses = [0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5].map((acc) => sample(300, acc));
    const cutoffs = weakCutoffs(misses, RELATIVE);
    expect(cutoffs.minAccuracy).toBe(0.375);
    expect(misses.filter((s) => s.recentAccuracy < cutoffs.minAccuracy)).toHaveLength(2);
  });

  it('stays absolute below MIN_RELATIVE_SAMPLE items', () => {
    expect(weakCutoffs(allSlow.slice(0, 3), RELATIVE).maxAvgLatencyMs).toBe(1000);
    expect(weakCutoffs([], RELATIVE).adjusted).toBe(false);
  });

  it('clamps weakestFraction into range', () => {
    expect(weakCutoffs(allSlow, { ...RELATIVE, weakestFraction: 0 }).adjusted).toBe(false);
    expect(weakCutoffs(allSlow, { ...RELATIVE, weakestFraction: 5 }).maxAvgLatencyMs).toBe(
      weakCutoffs(allSlow, { ...RELATIVE, weakestFraction: 0.9 }).maxAvgLatencyMs,
    );
  });
});

// ---------------------------------------------------------------------------
// weakLetters
// ---------------------------------------------------------------------------

describe('weakLetters', () => {
  it('flags letters below the accuracy threshold', () => {
    const stats = perLetterStats([
      rec('A', 200, true),
      rec('A', 200, true),
      rec('N', 200, false),
      rec('N', 200, true),
    ]);
    expect(weakLetters(stats, CRITERIA)).toEqual(['N']);
  });

  it('flags letters above the latency threshold even when perfectly accurate', () => {
    const stats = perLetterStats([rec('A', 200, true), rec('S', 2400, true)]);
    expect(weakLetters(stats, CRITERIA)).toEqual(['S']);
  });

  it('judges on the recent window, not lifetime history', () => {
    const logs = [
      rec('Q', 5000, false),
      rec('Q', 5000, false),
      rec('Q', 200, true),
      rec('Q', 200, true),
    ];
    const recent = perLetterStats(logs, { recentWindow: 2 });
    expect(weakLetters(recent, CRITERIA)).toEqual([]);
    const lifetime = perLetterStats(logs, { recentWindow: 20 });
    expect(weakLetters(lifetime, CRITERIA)).toEqual(['Q']);
  });

  it('respects minAttempts', () => {
    const stats = perLetterStats([rec('B', 4000, false)]);
    expect(weakLetters(stats, CRITERIA, 3)).toEqual([]);
    expect(weakLetters(stats, CRITERIA, 1)).toEqual(['B']);
  });

  it('orders worst-first: least accurate, then slowest', () => {
    const stats = perLetterStats([
      rec('A', 200, false),
      rec('A', 200, false),
      rec('B', 200, false),
      rec('B', 200, true),
      rec('C', 3000, true),
      rec('D', 9000, true),
    ]);
    expect(weakLetters(stats, CRITERIA)).toEqual(['A', 'B', 'D', 'C']);
  });

  it('never flags a letter with no reps', () => {
    expect(weakLetters(new Map(), CRITERIA)).toEqual([]);
  });

  it('weakLettersFromLogs uses the criteria window', () => {
    const logs = [rec('W', 5000, true), rec('X', 100, true)];
    expect(weakLettersFromLogs(logs, CRITERIA)).toContain('W');
    expect(weakLettersFromLogs(logs, CRITERIA)).not.toContain('X');
  });
});

describe('weakLetters — relative mode', () => {
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
  /** Every letter over the ceiling, but progressively worse: 1.2s … 2.6s. */
  const allSlow = LETTERS.map((letter, i) => rec(letter, 1200 + i * 200, true));

  it('flags only the worst slice when everything is above the ceiling', () => {
    const stats = perLetterStats(allSlow, { recentWindow: 20 });
    expect(weakLetters(stats, CRITERIA)).toHaveLength(8); // absolute: all of them
    expect(weakLetters(stats, RELATIVE)).toEqual(['H', 'G']); // relative: the slowest 25%
  });

  it('keeps flagging the worst as the whole population speeds up', () => {
    // Same shape, twice as fast, still over the ceiling — same two letters.
    const stats = perLetterStats(
      LETTERS.map((letter, i) => rec(letter, 600 + i * 100, true)),
      { recentWindow: 20 },
    );
    expect(weakLetters(stats, RELATIVE)).toEqual(['H', 'G']);
  });

  it('reports the cutoffs it judged on', () => {
    const report = weakLetterReport(perLetterStats(allSlow, { recentWindow: 20 }), RELATIVE);
    expect(report.cutoffs.maxAvgLatencyMs).toBe(2250);
    expect(report.cutoffs.sampleSize).toBe(8);
    expect(report.cutoffs.adjusted).toBe(true);
  });

  it('only counts letters that clear minAttempts towards the cutoffs', () => {
    // Eight twice-drilled letters plus a barely-tried outlier.
    const logs = [...allSlow, ...allSlow.map((r) => rec(r.letter, r.latencyMs, true))];
    const stats = perLetterStats([...logs, rec('X', 9000, true)], { recentWindow: 20 });
    // X is judged, and skews the cutoff up so H escapes it.
    expect(weakLetters(stats, RELATIVE, 1)).toEqual(['X', 'H']);
    // X is not judged, so the other eight set the cutoff between them.
    expect(weakLetters(stats, RELATIVE, 2)).toEqual(['H', 'G']);
  });

  it('still flags a genuinely slow letter among fast ones', () => {
    const logs = [
      ...LETTERS.slice(0, 7).map((letter) => rec(letter, 300, true)),
      rec('H', 1500, true),
    ];
    expect(weakLetters(perLetterStats(logs, { recentWindow: 20 }), RELATIVE)).toEqual(['H']);
  });

  it('leaves an on-target population alone', () => {
    const logs = LETTERS.map((letter, i) => rec(letter, 200 + i * 20, true));
    expect(weakLetters(perLetterStats(logs, { recentWindow: 20 }), RELATIVE)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Pairs
// ---------------------------------------------------------------------------

describe('perPairStats / weakPairsFromLogs', () => {
  const dict: Record<string, PairAssociation> = {
    KR: { pair: 'KR', word: 'kangaroo', createdAt: '', updatedAt: '' },
    AB: { pair: 'AB', word: 'abbey', createdAt: '', updatedAt: '' },
    ZZ: { pair: 'ZZ', word: '   ', createdAt: '', updatedAt: '' },
  };

  it('aggregates per pair and ignores ungraded reps for accuracy', () => {
    const stats = perPairStats([
      pair('KR', 800, true),
      pair('KR', 1200, null),
      pair('AB', 400, false),
    ]);
    expect(stats.get('KR')!.count).toBe(2);
    expect(stats.get('KR')!.accuracy).toBe(1);
    expect(stats.get('KR')!.meanMs).toBe(1000);
    expect(stats.get('AB')!.accuracy).toBe(0);
  });

  it('filters by direction', () => {
    const logs = [pair('KR', 100, true), pair('KR', 100, true, { direction: 'rapid' })];
    expect(perPairStats(logs, { direction: 'rapid' }).get('KR')!.count).toBe(1);
  });

  it('flags slow, inaccurate and word-less pairs', () => {
    const logs = [
      pair('KR', 300, true),
      pair('AB', 2500, true),
      pair('ZZ', 300, true, { pair: 'ZZ' }),
      pair('QQ', 300, true, { pair: 'QQ', hadAssociation: false }),
    ];
    const weak = weakPairsFromLogs(logs, dict, CRITERIA);
    expect(weak).toContain('AB'); // slow
    expect(weak).toContain('ZZ'); // blank word
    expect(weak).toContain('QQ'); // absent from the dictionary
    expect(weak).not.toContain('KR');
    // missing associations sort first
    expect(weak.indexOf('AB')).toBeGreaterThan(weak.indexOf('ZZ'));
  });

  it('returns nothing for no logs', () => {
    expect(weakPairsFromLogs([], dict, CRITERIA)).toEqual([]);
  });

  it('judges pairs against the other pairs in relative mode', () => {
    const pairs = ['AB', 'AC', 'AD', 'AE', 'AF', 'AG', 'AH', 'AI'];
    const words = Object.fromEntries(
      pairs.map((p) => [p, { pair: p, word: 'word', createdAt: '', updatedAt: '' }]),
    );
    // Every pair over the 1.0s ceiling, 1.2s … 2.6s.
    const logs = pairs.map((p, i) => pair(p, 1200 + i * 200, true));
    expect(weakPairsFromLogs(logs, words, CRITERIA)).toHaveLength(8);
    expect(weakPairsFromLogs(logs, words, RELATIVE)).toEqual(['AI', 'AH']);
  });

  it('still flags a word-less pair however fast it is', () => {
    const logs = [
      ...['AB', 'AC', 'AD', 'AE', 'AF', 'AG', 'AH'].map((p) => pair(p, 2000, true)),
      pair('QQ', 100, true, { pair: 'QQ' }),
    ];
    expect(weakPairsFromLogs(logs, dict, RELATIVE)).toContain('QQ');
  });

  it('keeps reps on unencoded pairs out of the latency numbers', () => {
    // The 4.2s was the time spent realising there was no word to recall; the
    // 900ms is the only real retrieval of KR that has happened.
    const stats = perPairStats([
      pair('KR', 4200, null, { hadAssociation: false }),
      pair('KR', 900, true),
    ]);
    const s = stats.get('KR')!;
    expect(s.count).toBe(2);
    expect(s.timedCount).toBe(1);
    expect(s.recentTimedCount).toBe(1);
    expect(s.meanMs).toBe(900);
    expect(s.recentMeanMs).toBe(900);
    expect(s.p90Ms).toBe(900);
  });

  it('reports no time at all for a pair only ever met unencoded', () => {
    const s = perPairStats([pair('QQ', 0, null, { pair: 'QQ', hadAssociation: false })]).get('QQ')!;
    expect(s.count).toBe(1);
    expect(s.timedCount).toBe(0);
    expect(s.meanMs).toBe(0);
  });

  it('does not call a pair slow on the strength of an untimed rep', () => {
    // KR is encoded and quick. Its one pre-encoding rep must not resurrect it.
    const logs = [pair('KR', 300, true), pair('KR', 5000, null, { hadAssociation: false })];
    expect(weakPairsFromLogs(logs, dict, CRITERIA)).not.toContain('KR');
  });

  it('does not let untimed pairs drag the relative cutoff onto healthy ones', () => {
    const pairs = ['AB', 'AC', 'AD', 'AE', 'AF', 'AG', 'AH', 'AI'];
    const words = Object.fromEntries(
      pairs.map((p) => [p, { pair: p, word: 'word', createdAt: '', updatedAt: '' }]),
    );
    // Eight encoded pairs at 1.2s–2.6s: relative mode should indict the worst
    // two, as it does above. A pile of zero-latency encounters with pairs that
    // have no word must not pull the cutoff down over the rest.
    const logs = [
      ...pairs.map((p, i) => pair(p, 1200 + i * 200, true)),
      ...['QQ', 'QR', 'QS', 'QT'].map((p) => pair(p, 0, null, { pair: p, hadAssociation: false })),
    ];
    const weak = weakPairsFromLogs(logs, words, RELATIVE);
    expect(weak.filter((p) => pairs.includes(p))).toEqual(['AI', 'AH']);
  });
});

// ---------------------------------------------------------------------------
// weightedPick
// ---------------------------------------------------------------------------

describe('weightedPick', () => {
  it('throws only on an empty list', () => {
    expect(() => weightedPick([], [])).toThrow();
  });

  it('always picks the only positively-weighted item', () => {
    const rng = mulberry32(1);
    for (let i = 0; i < 50; i++) {
      expect(weightedPick(['a', 'b', 'c'], [0, 1, 0], rng)).toBe('b');
    }
  });

  it('respects the weights statistically', () => {
    const rng = mulberry32(42);
    const counts = { a: 0, b: 0 };
    for (let i = 0; i < 4000; i++) {
      counts[weightedPick(['a', 'b'] as const, [3, 1], rng)] += 1;
    }
    const ratio = counts.a / (counts.a + counts.b);
    expect(ratio).toBeGreaterThan(0.7);
    expect(ratio).toBeLessThan(0.8);
  });

  it('falls back to a uniform pick when all weights are zero', () => {
    const rng = mulberry32(7);
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) seen.add(weightedPick(['a', 'b', 'c'], [0, 0, 0], rng));
    expect(seen.size).toBe(3);
  });

  it('falls back to uniform when the arrays are mismatched', () => {
    const rng = mulberry32(3);
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) seen.add(weightedPick(['a', 'b'], [5], rng));
    expect(seen.size).toBe(2);
  });

  it('treats negative and non-finite weights as zero', () => {
    const rng = mulberry32(9);
    for (let i = 0; i < 30; i++) {
      expect(weightedPick(['a', 'b'], [-4, 2], rng)).toBe('b');
      expect(weightedPick(['a', 'b'], [Number.NaN, 2], rng)).toBe('b');
    }
  });

  it('weakWeights biases the listed items', () => {
    expect(weakWeights(['A', 'B', 'C'], ['B'], 4)).toEqual([1, 4, 1]);
    expect(weakWeights(['A', 'B'], new Set(['A']))).toEqual([3, 1]);
  });
});

// ---------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------

describe('movingSeries', () => {
  // Built from local Date parts so the day bucketing assertions hold in any timezone.
  const localIso = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();
  const logs = [
    { timestamp: localIso(1, 10), v: 10 },
    { timestamp: localIso(1, 11), v: 20 },
    { timestamp: localIso(3, 11), v: 40 },
  ];

  it('emits one point per record for attempt buckets', () => {
    const series = movingSeries(logs, (l) => l.v, 'attempt');
    expect(series.map((p) => p.value)).toEqual([10, 20, 40]);
    expect(series.map((p) => p.index)).toEqual([0, 1, 2]);
    expect(series.every((p) => p.count === 1)).toBe(true);
  });

  it('averages per local day and skips empty days', () => {
    const series = movingSeries(logs, (l) => l.v, 'day');
    expect(series.length).toBe(2);
    expect(series[0].value).toBe(15);
    expect(series[0].count).toBe(2);
    expect(series[1].value).toBe(40);
    expect(series[0].key < series[1].key).toBe(true);
  });

  it('drops records whose value is null or not finite', () => {
    const series = movingSeries(
      logs,
      (l) => (l.v === 20 ? null : l.v === 40 ? Number.NaN : l.v),
      'attempt',
    );
    expect(series.map((p) => p.value)).toEqual([10]);
  });

  it('handles empty input', () => {
    expect(movingSeries([], () => 1, 'attempt')).toEqual([]);
    expect(movingSeries([], () => 1, 'day')).toEqual([]);
  });

  it('skips unparseable timestamps in day mode', () => {
    expect(movingSeries([{ timestamp: 'nope' }], () => 1, 'day')).toEqual([]);
    expect(localDayKey('nope')).toBe('');
  });
});

describe('movingAverage', () => {
  it('smooths with a trailing window', () => {
    expect(movingAverage([1, 2, 3, 4], 2)).toEqual([1, 1.5, 2.5, 3.5]);
  });

  it('copies the input for windows below 2', () => {
    expect(movingAverage([1, 2], 1)).toEqual([1, 2]);
  });
});

describe('compareWindows', () => {
  it('compares the last window against the one before it', () => {
    const trend = compareWindows([1000, 1000, 600, 600], 2);
    expect(trend.previous).toBe(1000);
    expect(trend.recent).toBe(600);
    expect(trend.delta).toBe(-400);
    expect(trend.comparable).toBe(true);
  });

  it('compares against a short previous window when that is all there is', () => {
    const trend = compareWindows([900, 500, 500], 2);
    expect(trend.previous).toBe(900);
    expect(trend.recent).toBe(500);
    expect(trend.comparable).toBe(true);
  });

  it('reports nothing to compare with a single window or less', () => {
    const trend = compareWindows([500, 700], 2);
    expect(trend.recent).toBe(600);
    expect(trend.previous).toBe(600);
    expect(trend.delta).toBe(0);
    expect(trend.comparable).toBe(false);
    expect(compareWindows([], 5).comparable).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

describe('formatters', () => {
  it('formats latencies as seconds', () => {
    expect(formatMs(1370)).toBe('1.37s');
    expect(formatMs(420, 1)).toBe('0.4s');
    expect(formatMs(Number.NaN)).toBe('–');
  });

  it('formats percentages', () => {
    expect(formatPercent(0.823)).toBe('82%');
    expect(formatPercent(1, 1)).toBe('100.0%');
  });

  it('formats durations as m:ss', () => {
    expect(formatDuration(95)).toBe('1:35');
    expect(formatDuration(9)).toBe('0:09');
    expect(formatDuration(-1)).toBe('0:00');
  });
});
