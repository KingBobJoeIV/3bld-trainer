import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../cube';
import type { PairAssociation, PairLog, WeakCriteria } from '../../storage/types';
import { perPairStats } from '../../analytics';
import {
  ALL_PAIRS,
  DEFAULT_SEQUENCE_LENGTH,
  RESOLVE_STREAK,
  WEAK_WEIGHT,
  buildPairPool,
  coverageReport,
  dictionaryRows,
  drawPair,
  drawPairSequence,
  formatPairSequence,
  generatePairSequence,
  hasWord,
  isMemoPair,
  isValidPair,
  matchesQuery,
  pairLetters,
  perPairLatency,
  randomPair,
  recordStreak,
  savedPairs,
  sessionRows,
  sanitizePairInput,
  summarize,
  weakPairSet,
  wordFor,
} from './pairLogic';
import type { DictionaryRow, SessionRep } from './pairLogic';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const CRITERIA: WeakCriteria = {
  recentWindow: 20,
  maxAvgLatencyMs: 1000,
  minAccuracy: 0.9,
  relative: false,
  weakestFraction: 0.25,
};

let clock = 0;
function ts(): string {
  clock += 1000;
  return new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + clock).toISOString();
}

function assoc(pair: string, word: string, note?: string): PairAssociation {
  const at = ts();
  return { pair, word, ...(note === undefined ? {} : { note }), createdAt: at, updatedAt: at };
}

function dict(...entries: PairAssociation[]): Record<string, PairAssociation> {
  return Object.fromEntries(entries.map((e) => [e.pair, e]));
}

function log(
  pair: string,
  latencyMs: number,
  correct: boolean | null,
  overrides: Partial<PairLog> = {},
): PairLog {
  return {
    id: `p${clock}`,
    timestamp: ts(),
    pair,
    direction: 'pair-to-word',
    latencyMs,
    correct,
    hadAssociation: true,
    ...overrides,
  };
}

function rep(
  pair: string,
  latencyMs: number,
  correct: boolean | null,
  hadAssociation = true,
): SessionRep {
  return { pair, latencyMs, correct, hadAssociation };
}

// ---------------------------------------------------------------------------
// Pair primitives
// ---------------------------------------------------------------------------

describe('pair primitives', () => {
  it('enumerates every ordered pair of distinct letters', () => {
    expect(ALL_PAIRS).toHaveLength(24 * 23);
    expect(new Set(ALL_PAIRS).size).toBe(24 * 23);
    // Order matters: KR and RK are different memo images.
    expect(ALL_PAIRS).toContain('KR');
    expect(ALL_PAIRS).toContain('RK');
    // Same-letter pairs never occur in a memo.
    expect(ALL_PAIRS.some((p) => p[0] === p[1])).toBe(false);
    // Y and Z are not Speffz letters.
    expect(ALL_PAIRS.every((p) => /^[A-X]{2}$/.test(p))).toBe(true);
  });

  it('validates pairs, allowing same-letter keys in the dictionary only', () => {
    expect(isValidPair('KR')).toBe(true);
    expect(isValidPair('AA')).toBe(true);
    expect(isMemoPair('AA')).toBe(false);
    expect(isMemoPair('KR')).toBe(true);
    for (const bad of ['', 'K', 'KRB', 'kr', 'KY', 'K1']) expect(isValidPair(bad)).toBe(false);
  });

  it('sanitises pair input to two uppercase Speffz letters', () => {
    expect(sanitizePairInput(' k r ')).toBe('KR');
    expect(sanitizePairInput('krb')).toBe('KR');
    expect(sanitizePairInput('k9y-r')).toBe('KR');
    expect(sanitizePairInput('')).toBe('');
    expect(sanitizePairInput('yz')).toBe('');
  });

  it('splits and formats pairs', () => {
    expect(pairLetters('KR')).toEqual(['K', 'R']);
    expect(pairLetters('K')).toBeNull();
    expect(formatPairSequence(['KR', 'BT', 'LF'])).toBe('KR BT LF');
    expect(formatPairSequence([])).toBe('');
  });

  it('treats a blank word as no association', () => {
    const d = dict(assoc('KR', 'car'), assoc('BT', '   '));
    expect(hasWord(d, 'KR')).toBe(true);
    expect(hasWord(d, 'BT')).toBe(false);
    expect(hasWord(d, 'ZZ')).toBe(false);
    expect(wordFor(d, 'KR')).toBe('car');
    expect(wordFor(d, 'BT')).toBe('');
    expect(savedPairs(d)).toEqual(['KR']);
  });
});

// ---------------------------------------------------------------------------
// Random generation
// ---------------------------------------------------------------------------

describe('randomPair', () => {
  it('always produces two distinct Speffz letters', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 500; i++) {
      const pair = randomPair(rng);
      expect(isMemoPair(pair)).toBe(true);
    }
  });
});

describe('generatePairSequence', () => {
  it('produces exactly `count` memo pairs', () => {
    const seq = generatePairSequence(DEFAULT_SEQUENCE_LENGTH, { rng: mulberry32(3) });
    expect(seq).toHaveLength(6);
    for (const pair of seq) expect(isMemoPair(pair)).toBe(true);
  });

  it('never repeats a pair back-to-back by default', () => {
    const rng = mulberry32(11);
    for (let trial = 0; trial < 40; trial++) {
      const seq = generatePairSequence(12, { rng });
      for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    }
  });

  it('honours a restricted pool and drops non-memo entries from it', () => {
    const seq = generatePairSequence(20, { pool: ['KR', 'BT', 'AA'], rng: mulberry32(5) });
    expect(seq).toHaveLength(20);
    expect(new Set(seq)).toEqual(new Set(['KR', 'BT']));
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
  });

  it('terminates on a single-member pool even though repeats are unavoidable', () => {
    const seq = generatePairSequence(4, { pool: ['KR'], rng: mulberry32(5) });
    expect(seq).toEqual(['KR', 'KR', 'KR', 'KR']);
  });

  it('handles degenerate counts', () => {
    expect(generatePairSequence(0)).toEqual([]);
    expect(generatePairSequence(-3)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Pool building
// ---------------------------------------------------------------------------

describe('weakPairSet', () => {
  it('unions the manual queue with log-derived weakness', () => {
    const d = dict(assoc('KR', 'car'), assoc('BT', 'boot'), assoc('SN', 'sun'));
    // BT is slow (well over the 1000ms criterion).
    const logs = [log('BT', 2500, true), log('BT', 2600, true), log('KR', 400, true)];
    const set = weakPairSet({ dictionary: d, weakQueue: ['SN'], logs, criteria: CRITERIA });
    expect(set.has('SN')).toBe(true);
    expect(set.has('BT')).toBe(true);
    expect(set.has('KR')).toBe(false);
  });

  it('is empty for an empty dictionary and no logs', () => {
    expect(weakPairSet({ dictionary: {}, criteria: CRITERIA }).size).toBe(0);
  });
});

describe('buildPairPool', () => {
  const d = dict(assoc('KR', 'car'), assoc('BT', 'boot'), assoc('SN', 'sun'), assoc('XX', ''));

  it('draws from saved pairs only by default', () => {
    const pool = buildPairPool({ dictionary: d, criteria: CRITERIA });
    expect(pool.pairs).toEqual(['BT', 'KR', 'SN']);
    expect(pool.weights).toEqual([1, 1, 1]);
    expect(pool.weakFallback).toBe(false);
  });

  it('weights weak pairs 3x without removing the rest', () => {
    const pool = buildPairPool({ dictionary: d, weakQueue: ['SN'], criteria: CRITERIA });
    expect(pool.pairs).toEqual(['BT', 'KR', 'SN']);
    expect(pool.weights).toEqual([1, 1, WEAK_WEIGHT]);
  });

  it('narrows to weak pairs when weakOnly is set', () => {
    const pool = buildPairPool({
      dictionary: d,
      weakQueue: ['SN', 'KR'],
      criteria: CRITERIA,
      weakOnly: true,
    });
    expect(pool.pairs.sort()).toEqual(['KR', 'SN']);
    expect(pool.weakFallback).toBe(false);
  });

  it('falls back to the full pool when weakOnly would leave nothing', () => {
    const pool = buildPairPool({ dictionary: d, criteria: CRITERIA, weakOnly: true });
    expect(pool.pairs).toEqual(['BT', 'KR', 'SN']);
    expect(pool.weakFallback).toBe(true);
  });

  it('excludes weak-queue pairs that have no association', () => {
    // A weak pair the user never wrote a word for cannot be drilled pair->word.
    const pool = buildPairPool({
      dictionary: d,
      weakQueue: ['LF'],
      criteria: CRITERIA,
      weakOnly: true,
    });
    expect(pool.pairs).not.toContain('LF');
    expect(pool.weakFallback).toBe(true);
  });

  it('opens up to every memo pair when includeUnsaved is set', () => {
    const pool = buildPairPool({ dictionary: d, criteria: CRITERIA, includeUnsaved: true });
    expect(pool.pairs).toHaveLength(24 * 23);
    expect(pool.pairs).toContain('LF');
  });

  it('yields an empty pool for an empty dictionary, without throwing', () => {
    const pool = buildPairPool({ dictionary: {}, criteria: CRITERIA });
    expect(pool.pairs).toEqual([]);
    expect(drawPair(pool, mulberry32(1))).toBeNull();
  });
});

describe('drawPair', () => {
  const d = dict(assoc('KR', 'car'), assoc('BT', 'boot'), assoc('SN', 'sun'));

  it('avoids repeating the previous pair when it can', () => {
    const pool = buildPairPool({ dictionary: d, criteria: CRITERIA });
    const rng = mulberry32(42);
    for (let i = 0; i < 200; i++) expect(drawPair(pool, rng, 'KR')).not.toBe('KR');
  });

  it('returns the only pair even when asked to avoid it', () => {
    const pool = buildPairPool({ dictionary: dict(assoc('KR', 'car')), criteria: CRITERIA });
    expect(drawPair(pool, mulberry32(1), 'KR')).toBe('KR');
  });

  it('draws weak pairs roughly 3x as often', () => {
    const pool = buildPairPool({ dictionary: d, weakQueue: ['SN'], criteria: CRITERIA });
    const rng = mulberry32(2026);
    const counts: Record<string, number> = { KR: 0, BT: 0, SN: 0 };
    for (let i = 0; i < 6000; i++) {
      const pair = drawPair(pool, rng);
      if (pair) counts[pair] += 1;
    }
    // 3:1:1 -> SN should be far ahead of either healthy pair.
    expect(counts.SN).toBeGreaterThan(counts.KR * 1.8);
    expect(counts.SN).toBeGreaterThan(counts.BT * 1.8);
  });
});

describe('drawPairSequence', () => {
  const d = dict(assoc('KR', 'car'), assoc('BT', 'boot'), assoc('SN', 'sun'));

  it('draws `count` pairs with no back-to-back repeat', () => {
    const pool = buildPairPool({ dictionary: d, criteria: CRITERIA });
    const seq = drawPairSequence(pool, 6, mulberry32(13));
    expect(seq).toHaveLength(6);
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    for (const p of seq) expect(pool.pairs).toContain(p);
  });

  it('stays inside a weak-only pool', () => {
    const pool = buildPairPool({
      dictionary: d,
      weakQueue: ['SN'],
      criteria: CRITERIA,
      weakOnly: true,
    });
    expect(drawPairSequence(pool, 5, mulberry32(1))).toEqual(['SN', 'SN', 'SN', 'SN', 'SN']);
  });

  it('returns nothing for an empty pool instead of hanging', () => {
    const pool = buildPairPool({ dictionary: {}, criteria: CRITERIA });
    expect(drawPairSequence(pool, 6, mulberry32(1))).toEqual([]);
  });

  it('can draw a full 552-pair pool for a long sequence', () => {
    const pool = buildPairPool({ dictionary: {}, criteria: CRITERIA, includeUnsaved: true });
    const seq = drawPairSequence(pool, 12, mulberry32(21));
    expect(seq).toHaveLength(12);
    for (const p of seq) expect(isMemoPair(p)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Weak resolution streaks
// ---------------------------------------------------------------------------

describe('recordStreak', () => {
  it('resolves after three correct answers in a row', () => {
    let streaks: Record<string, number> = {};
    const results: boolean[] = [];
    for (let i = 0; i < RESOLVE_STREAK; i++) {
      const out = recordStreak(streaks, 'KR', true);
      streaks = out.streaks;
      results.push(out.resolved);
    }
    expect(results).toEqual([false, false, true]);
  });

  it('resets the run on a miss', () => {
    let streaks: Record<string, number> = {};
    streaks = recordStreak(streaks, 'KR', true).streaks;
    streaks = recordStreak(streaks, 'KR', true).streaks;
    const missed = recordStreak(streaks, 'KR', false);
    expect(missed.resolved).toBe(false);
    expect(missed.streaks.KR).toBe(0);
    streaks = missed.streaks;
    streaks = recordStreak(streaks, 'KR', true).streaks;
    streaks = recordStreak(streaks, 'KR', true).streaks;
    expect(recordStreak(streaks, 'KR', true).resolved).toBe(true);
  });

  it('resets the run on an ungraded rep', () => {
    let streaks: Record<string, number> = {};
    streaks = recordStreak(streaks, 'KR', true).streaks;
    streaks = recordStreak(streaks, 'KR', null).streaks;
    expect(streaks.KR).toBe(0);
  });

  it('counts each pair independently', () => {
    let streaks: Record<string, number> = {};
    for (let i = 0; i < 2; i++) streaks = recordStreak(streaks, 'KR', true).streaks;
    for (let i = 0; i < 2; i++) streaks = recordStreak(streaks, 'BT', true).streaks;
    expect(recordStreak(streaks, 'KR', true).resolved).toBe(true);
    expect(recordStreak(streaks, 'SN', true).resolved).toBe(false);
  });

  it('starts counting again after a resolve, so a re-added pair can clear too', () => {
    let streaks: Record<string, number> = {};
    for (let i = 0; i < RESOLVE_STREAK; i++) streaks = recordStreak(streaks, 'KR', true).streaks;
    expect(streaks.KR).toBe(0);
    const again = [0, 1, 2].map(() => {
      const out = recordStreak(streaks, 'KR', true);
      streaks = out.streaks;
      return out.resolved;
    });
    expect(again).toEqual([false, false, true]);
  });

  it('does not mutate the input map', () => {
    const streaks = Object.freeze({ KR: 1 });
    expect(() => recordStreak(streaks, 'KR', true)).not.toThrow();
    expect(streaks.KR).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

describe('coverageReport', () => {
  it('lists encountered pairs with no word, most recent first', () => {
    const d = dict(assoc('KR', 'car'));
    const logs = [
      log('KR', 500, true),
      log('BT', 900, false, { hadAssociation: false }),
      log('SN', 900, false, { hadAssociation: false }),
      log('BT', 900, false, { hadAssociation: false }),
    ];
    const report = coverageReport(d, logs);
    expect(report.savedCount).toBe(1);
    expect(report.encounteredCount).toBe(3);
    expect(report.missing).toEqual(['BT', 'SN']);
  });

  it('counts a blank word as missing', () => {
    const report = coverageReport(dict(assoc('KR', '  ')), [log('KR', 500, true)]);
    expect(report.savedCount).toBe(0);
    expect(report.missing).toEqual(['KR']);
  });

  it('handles no logs at all', () => {
    const report = coverageReport(dict(assoc('KR', 'car')), []);
    expect(report).toEqual({ savedCount: 1, encounteredCount: 0, missing: [] });
  });
});

// ---------------------------------------------------------------------------
// Dictionary table
// ---------------------------------------------------------------------------

describe('dictionaryRows', () => {
  const d = dict(
    assoc('SN', 'sun'),
    assoc('KR', 'car', 'phonetic, not spelling'),
    assoc('BT', 'boot'),
  );

  it('sorts alphabetically by default', () => {
    expect(dictionaryRows({ dictionary: d }).map((r) => r.pair)).toEqual(['BT', 'KR', 'SN']);
  });

  it('sorts by newest first', () => {
    // Fixtures were created SN, KR, BT in that order.
    expect(dictionaryRows({ dictionary: d, sort: 'recent' }).map((r) => r.pair)).toEqual([
      'BT',
      'KR',
      'SN',
    ]);
  });

  it('sorts weakest first, sinking never-drilled pairs', () => {
    const logs = [
      log('KR', 3000, true),
      log('KR', 3200, true),
      log('BT', 400, false),
      log('BT', 420, true),
    ];
    const rows = dictionaryRows({
      dictionary: d,
      stats: perPairStats(logs, { recentWindow: CRITERIA.recentWindow }),
      weak: weakPairSet({ dictionary: d, logs, criteria: CRITERIA }),
      sort: 'weakest',
    });
    // SN has never been drilled, so it cannot be weak — it goes last.
    expect(rows[rows.length - 1].pair).toBe('SN');
    expect(rows.slice(0, 2).map((r) => r.pair).sort()).toEqual(['BT', 'KR']);
    // BT is 50% accurate; KR is accurate but slow. Inaccuracy sorts first.
    expect(rows[0].pair).toBe('BT');
  });

  it('filters on pair, word and note, case-insensitively', () => {
    expect(dictionaryRows({ dictionary: d, query: 'kr' }).map((r) => r.pair)).toEqual(['KR']);
    expect(dictionaryRows({ dictionary: d, query: 'SUN' }).map((r) => r.pair)).toEqual(['SN']);
    expect(dictionaryRows({ dictionary: d, query: 'phonetic' }).map((r) => r.pair)).toEqual(['KR']);
    expect(dictionaryRows({ dictionary: d, query: 'zzz' })).toEqual([]);
    expect(dictionaryRows({ dictionary: d, query: '  ' })).toHaveLength(3);
  });

  it('matchesQuery ignores surrounding whitespace', () => {
    const row: DictionaryRow = {
      pair: 'KR',
      word: 'car',
      note: '',
      createdAt: '',
      updatedAt: '',
      stats: null,
      weak: false,
    };
    expect(matchesQuery(row, '  car ')).toBe(true);
    expect(matchesQuery(row, '')).toBe(true);
    expect(matchesQuery(row, 'cat')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Session bookkeeping
// ---------------------------------------------------------------------------

describe('summarize', () => {
  it('reports zeros for an empty session', () => {
    expect(summarize([], 1000)).toEqual({
      reps: 0,
      meanMs: 0,
      accuracy: null,
      unsaved: 0,
      timed: 0,
      onTarget: true,
    });
  });

  it('ignores ungraded reps in accuracy, and unencoded ones in latency', () => {
    const summary = summarize(
      [rep('KR', 400, true), rep('BT', 800, false), rep('SN', 1200, null, false)],
      1000,
    );
    expect(summary.reps).toBe(3);
    // SN had no association, so its 1200 is not a retrieval time at all.
    expect(summary.meanMs).toBe(600);
    expect(summary.timed).toBe(2);
    expect(summary.accuracy).toBe(0.5);
    expect(summary.unsaved).toBe(1);
    expect(summary.onTarget).toBe(true);
  });

  it('reports no mean at all for a session that only met unencoded pairs', () => {
    const summary = summarize([rep('KR', 0, null, false), rep('BT', 0, null, false)], 1000);
    expect(summary.reps).toBe(2);
    expect(summary.timed).toBe(0);
    expect(summary.meanMs).toBe(0);
    expect(summary.unsaved).toBe(2);
    // Nothing was measured, so nothing missed the target.
    expect(summary.onTarget).toBe(true);
  });

  it('reports null accuracy when nothing was graded', () => {
    const summary = summarize([rep('KR', 1500, null), rep('BT', 1700, null)], 1000);
    expect(summary.accuracy).toBeNull();
    expect(summary.onTarget).toBe(false);
  });
});

describe('sessionRows', () => {
  it('groups by pair, worst first, and flags weak pairs', () => {
    const rows = sessionRows(
      [
        rep('KR', 400, true),
        rep('KR', 600, true),
        rep('BT', 900, false),
        rep('SN', 2000, true),
      ],
      new Set(['SN']),
    );
    expect(rows.map((r) => r.pair)).toEqual(['BT', 'SN', 'KR']);
    expect(rows[2]).toMatchObject({ pair: 'KR', count: 2, meanMs: 500, accuracy: 1 });
    expect(rows[1].weak).toBe(true);
    expect(rows[0].accuracy).toBe(0);
  });

  it('reports null accuracy for a pair that was only acknowledged', () => {
    const rows = sessionRows([rep('KR', 700, null, false)]);
    expect(rows[0].accuracy).toBeNull();
    expect(rows[0].hadAssociation).toBe(false);
  });

  it('averages only the timed reps of a pair', () => {
    // The unencoded encounter carries no time; averaging it in would halve
    // the pair's apparent latency the moment a word is written for it.
    const rows = sessionRows([rep('KR', 0, null, false), rep('KR', 900, true)]);
    expect(rows[0]).toMatchObject({ pair: 'KR', count: 2, meanMs: 900 });
  });

  it('handles an empty session', () => {
    expect(sessionRows([])).toEqual([]);
  });
});

describe('perPairLatency', () => {
  it('splits the block time evenly', () => {
    expect(perPairLatency(6000, 6)).toBe(1000);
  });

  it('never divides by zero', () => {
    expect(perPairLatency(6000, 0)).toBe(0);
    expect(perPairLatency(6000, -1)).toBe(0);
  });
});
