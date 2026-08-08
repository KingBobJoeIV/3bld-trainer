import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../cube';
import type { SpeffzLetter } from '../../cube';
import type { WeakCriteria } from '../../storage';
import {
  DEFAULT_CONFIG,
  MIN_WEAK_POOL,
  applyWeakOnly,
  bucketCounts,
  buildCardPool,
  cardKey,
  cardWeights,
  configFromParams,
  configLetters,
  configSubtitle,
  configToParams,
  cubeModeLabel,
  customIsEmpty,
  effectiveAnswerMode,
  hasDrillParams,
  isUnderTarget,
  isWeakSessionRow,
  latencyBucketIndex,
  latencyBuckets,
  missedReps,
  pickNextCard,
  sameCard,
  sessionCardStats,
  sessionRecordFrom,
  summarizeSession,
} from './shared';
import type { CardItem, DrillConfig, SessionRep, WeakSets } from './shared';

const config = (patch: Partial<DrillConfig> = {}): DrillConfig => ({ ...DEFAULT_CONFIG, ...patch });

const weakSets = (corner: string[] = [], edge: string[] = []): WeakSets => ({
  corner: new Set(corner as SpeffzLetter[]),
  edge: new Set(edge as SpeffzLetter[]),
});

const rep = (
  letter: string,
  pieceType: 'corner' | 'edge',
  latencyMs: number,
  correct = true,
): SessionRep => ({ letter: letter as SpeffzLetter, pieceType, latencyMs, correct });

const CRITERIA: WeakCriteria = {
  recentWindow: 20,
  maxAvgLatencyMs: 1000,
  minAccuracy: 0.9,
  relative: false,
  weakestFraction: 0.25,
};

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

describe('configLetters', () => {
  it('resolves the presets', () => {
    expect(configLetters(config({ preset: 'all' }))).toHaveLength(24);
    expect(configLetters(config({ preset: 'a-l' })).join('')).toBe('ABCDEFGHIJKL');
    expect(configLetters(config({ preset: 'm-x' })).join('')).toBe('MNOPQRSTUVWX');
  });

  it('parses custom pools in every accepted shape', () => {
    expect(configLetters(config({ preset: 'custom', custom: 'ANQS' })).join('')).toBe('ANQS');
    expect(configLetters(config({ preset: 'custom', custom: 'a,n,q' })).join('')).toBe('ANQ');
    expect(configLetters(config({ preset: 'custom', custom: 'A-D' })).join('')).toBe('ABCD');
  });

  it('falls back to all 24 for an unusable custom pool', () => {
    expect(configLetters(config({ preset: 'custom', custom: '???' }))).toHaveLength(24);
    expect(customIsEmpty(config({ preset: 'custom', custom: '???' }))).toBe(true);
    expect(customIsEmpty(config({ preset: 'custom', custom: 'AB' }))).toBe(false);
    expect(customIsEmpty(config({ preset: 'all' }))).toBe(false);
  });
});

describe('configFromParams', () => {
  const parse = (q: string) => configFromParams(new URLSearchParams(q));

  it('defaults with no params', () => {
    expect(parse('')).toEqual(DEFAULT_CONFIG);
    expect(hasDrillParams(new URLSearchParams(''))).toBe(false);
  });

  it('reads the query contract', () => {
    const c = parse('type=edge&letters=A-L&weak=1&count=30');
    expect(c.pieceType).toBe('edge');
    expect(c.preset).toBe('a-l');
    expect(c.weakOnly).toBe(true);
    expect(c.count).toBe(30);
    expect(hasDrillParams(new URLSearchParams('type=edge'))).toBe(true);
  });

  it('snaps recognised ranges onto presets and keeps the rest custom', () => {
    expect(parse('letters=M-X').preset).toBe('m-x');
    expect(parse('letters=A-X').preset).toBe('all');
    const custom = parse('letters=ANQS');
    expect(custom.preset).toBe('custom');
    expect(custom.custom).toBe('ANQS');
  });

  it('treats an absent count as endless and junk counts as the default', () => {
    expect(parse('type=corner').count).toBeNull();
    expect(parse('count=abc').count).toBe(50);
    expect(parse('count=-4').count).toBe(50);
  });

  it('round-trips through configToParams', () => {
    const original = config({ pieceType: 'mixed', preset: 'custom', custom: 'ANQ', weakOnly: true, count: 25 });
    const round = configFromParams(new URLSearchParams(configToParams(original)));
    expect(round.pieceType).toBe('mixed');
    expect(round.preset).toBe('custom');
    expect(round.custom).toBe('ANQ');
    expect(round.weakOnly).toBe(true);
    expect(round.count).toBe(25);
  });
});

// ---------------------------------------------------------------------------
// Cube mode (?cube= / ?answer=)
// ---------------------------------------------------------------------------

describe('cube and answer params', () => {
  const parse = (q: string) => configFromParams(new URLSearchParams(q));

  it('defaults to the solved cube and the position letter', () => {
    expect(DEFAULT_CONFIG.cube).toBe('solved');
    expect(DEFAULT_CONFIG.answer).toBe('position');
    expect(parse('').cube).toBe('solved');
    expect(parse('type=edge').answer).toBe('position');
  });

  it('reads ?cube and ?answer', () => {
    expect(parse('cube=scrambled').cube).toBe('scrambled');
    expect(parse('cube=solved').cube).toBe('solved');
    expect(parse('cube=scrambled&answer=target').answer).toBe('target');
    expect(parse('cube=scrambled&answer=position').answer).toBe('position');
  });

  it('falls back to the defaults on junk', () => {
    expect(parse('cube=banana').cube).toBe('solved');
    expect(parse('cube=scrambled&answer=banana').answer).toBe('position');
  });

  it('treats either one as a deep link', () => {
    expect(hasDrillParams(new URLSearchParams('cube=scrambled'))).toBe(true);
    expect(hasDrillParams(new URLSearchParams('answer=target'))).toBe(true);
    // The original four are untouched.
    expect(hasDrillParams(new URLSearchParams('type=edge'))).toBe(true);
    expect(hasDrillParams(new URLSearchParams('nope=1'))).toBe(false);
  });

  it('round-trips a scrambled session, both answer modes', () => {
    for (const answer of ['position', 'target'] as const) {
      const original = config({ pieceType: 'edge', cube: 'scrambled', answer, count: 100 });
      const params = configToParams(original);
      expect(params.cube).toBe('scrambled');
      expect(params.answer).toBe(answer);
      const round = configFromParams(new URLSearchParams(params));
      expect(round.cube).toBe('scrambled');
      expect(round.answer).toBe(answer);
      expect(round.pieceType).toBe('edge');
      expect(round.count).toBe(100);
    }
  });

  it('keeps solved-cube links exactly as they were', () => {
    const params = configToParams(config({ pieceType: 'corner', weakOnly: true }));
    expect(params).toEqual({ type: 'corner', weak: '1' });
    // An answer mode set while solved is not serialised — it does not apply.
    expect(configToParams(config({ answer: 'target' })).answer).toBeUndefined();
    expect(effectiveAnswerMode(config({ answer: 'target' }))).toBe('position');
    expect(effectiveAnswerMode(config({ cube: 'scrambled', answer: 'target' }))).toBe('target');
  });

  it('labels the mode so sessions are distinguishable', () => {
    expect(cubeModeLabel(config())).toBeNull();
    expect(cubeModeLabel(config({ cube: 'scrambled' }))).toContain('scrambled');
    expect(cubeModeLabel(config({ cube: 'scrambled', answer: 'target' }))).toContain('belongs');
    expect(configSubtitle(config(), 24)).not.toContain('scrambled');
    expect(configSubtitle(config({ cube: 'scrambled', answer: 'target' }), 24)).toContain(
      'scrambled · where it belongs',
    );
  });
});

// ---------------------------------------------------------------------------
// Card pool
// ---------------------------------------------------------------------------

describe('buildCardPool', () => {
  it('makes one card per letter for a single piece type', () => {
    const pool = buildCardPool('corner', ['A', 'B'] as SpeffzLetter[]);
    expect(pool.map(cardKey)).toEqual(['A:corner', 'B:corner']);
  });

  it('makes corner AND edge cards for mixed', () => {
    const pool = buildCardPool('mixed', ['A', 'B'] as SpeffzLetter[]);
    expect(pool.map(cardKey)).toEqual(['A:corner', 'A:edge', 'B:corner', 'B:edge']);
  });

  it('covers all 24 letters, 48 cards when mixed', () => {
    expect(buildCardPool('edge', configLetters(config()))).toHaveLength(24);
    expect(buildCardPool('mixed', configLetters(config()))).toHaveLength(48);
  });
});

describe('applyWeakOnly', () => {
  const pool = buildCardPool('mixed', ['A', 'B', 'C', 'D'] as SpeffzLetter[]);

  it('narrows to the weak cards when there are enough', () => {
    const weak = weakSets(['A', 'B'], ['C']);
    const result = applyWeakOnly(pool, weak);
    expect(result.backfilled).toBe(false);
    expect(result.weakCount).toBe(3);
    expect(result.pool.map(cardKey).sort()).toEqual(['A:corner', 'B:corner', 'C:edge']);
  });

  it('keeps corner and edge weakness separate', () => {
    const result = applyWeakOnly(pool, weakSets(['A', 'B', 'C'], []));
    expect(result.pool.every((c) => c.pieceType === 'corner')).toBe(true);
  });

  it('backfills the full pool below the minimum', () => {
    const result = applyWeakOnly(pool, weakSets(['A'], []));
    expect(result.backfilled).toBe(true);
    expect(result.weakCount).toBe(1);
    expect(result.pool).toHaveLength(pool.length);
  });

  it('backfills when nothing is weak yet', () => {
    const result = applyWeakOnly(pool, weakSets());
    expect(result.backfilled).toBe(true);
    expect(result.pool).toHaveLength(pool.length);
    expect(MIN_WEAK_POOL).toBe(3);
  });
});

describe('cardWeights', () => {
  it('up-weights weak cards only', () => {
    const pool = buildCardPool('mixed', ['A', 'B'] as SpeffzLetter[]);
    expect(cardWeights(pool, weakSets(['A'], ['B']))).toEqual([3, 1, 1, 3]);
  });

  it('is uniform without weak letters', () => {
    const pool = buildCardPool('corner', ['A', 'B', 'C'] as SpeffzLetter[]);
    expect(cardWeights(pool, weakSets())).toEqual([1, 1, 1]);
  });
});

describe('pickNextCard', () => {
  const pool = buildCardPool('corner', ['A', 'B', 'C', 'D'] as SpeffzLetter[]);

  it('never repeats the previous card', () => {
    const rng = mulberry32(7);
    let previous: CardItem | null = null;
    for (let i = 0; i < 500; i++) {
      const next = pickNextCard(pool, previous, null, rng);
      expect(sameCard(next, previous)).toBe(false);
      previous = next;
    }
  });

  it('stays inside the pool', () => {
    const rng = mulberry32(3);
    const keys = new Set(pool.map(cardKey));
    for (let i = 0; i < 200; i++) {
      expect(keys.has(cardKey(pickNextCard(pool, null, null, rng)))).toBe(true);
    }
  });

  it('returns the only card when the pool has one', () => {
    const single = buildCardPool('edge', ['K'] as SpeffzLetter[]);
    const card = pickNextCard(single, single[0], null, mulberry32(1));
    expect(cardKey(card)).toBe('K:edge');
  });

  it('throws on an empty pool', () => {
    expect(() => pickNextCard([], null, null)).toThrow();
  });

  it('draws weak cards roughly 3x as often as the rest', () => {
    const rng = mulberry32(42);
    const full = buildCardPool('corner', configLetters(config()));
    const weights = cardWeights(full, weakSets(['A']));
    const counts = new Map<string, number>();
    let previous: CardItem | null = null;
    for (let i = 0; i < 24000; i++) {
      const next = pickNextCard(full, previous, weights, rng);
      counts.set(cardKey(next), (counts.get(cardKey(next)) ?? 0) + 1);
      previous = next;
    }
    const a = counts.get('A:corner') ?? 0;
    const others = [...counts].filter(([k]) => k !== 'A:corner').map(([, n]) => n);
    const average = others.reduce((sum, n) => sum + n, 0) / others.length;
    expect(a / average).toBeGreaterThan(2.4);
    expect(a / average).toBeLessThan(3.6);
  });

  it('up-weighting never breaks the no-repeat rule', () => {
    const rng = mulberry32(11);
    const weights = cardWeights(pool, weakSets(['A']));
    let previous: CardItem | null = null;
    for (let i = 0; i < 400; i++) {
      const next = pickNextCard(pool, previous, weights, rng);
      expect(sameCard(next, previous)).toBe(false);
      previous = next;
    }
  });

  it('distinguishes corner and edge cards of the same letter', () => {
    const mixed = buildCardPool('mixed', ['A'] as SpeffzLetter[]);
    const next = pickNextCard(mixed, { letter: 'A' as SpeffzLetter, pieceType: 'corner' }, null, mulberry32(9));
    expect(cardKey(next)).toBe('A:edge');
  });

  it('returns a fresh object each draw so identity changes per card', () => {
    const first = pickNextCard(pool, null, null, mulberry32(5));
    const again = pickNextCard(pool, null, null, mulberry32(5));
    expect(first).not.toBe(again);
    expect(first).toEqual(again);
  });
});

// ---------------------------------------------------------------------------
// Session aggregation
// ---------------------------------------------------------------------------

describe('summarizeSession', () => {
  it('is safe on an empty session', () => {
    const s = summarizeSession([], 500);
    expect(s).toMatchObject({ count: 0, correct: 0, misses: 0, accuracy: 1, underTarget: 0 });
  });

  it('aggregates counts, accuracy and latency', () => {
    const reps = [
      rep('A', 'corner', 300),
      rep('B', 'corner', 500),
      rep('C', 'corner', 900, false),
      rep('D', 'corner', 1300),
    ];
    const s = summarizeSession(reps, 500);
    expect(s.count).toBe(4);
    expect(s.misses).toBe(1);
    expect(s.accuracy).toBe(0.75);
    expect(s.meanMs).toBe(750);
    expect(s.medianMs).toBe(700);
    expect(s.bestMs).toBe(300);
    expect(s.underTarget).toBe(2);
    expect(s.underTargetRate).toBe(0.5);
  });

  it('counts a rep exactly on target as under', () => {
    expect(isUnderTarget(500, 500)).toBe(true);
    expect(isUnderTarget(501, 500)).toBe(false);
  });
});

describe('sessionCardStats', () => {
  const reps = [
    rep('A', 'corner', 300),
    rep('A', 'corner', 500),
    rep('A', 'edge', 1400),
    rep('N', 'corner', 1500, false),
    rep('N', 'corner', 1400),
  ];

  it('groups by letter AND piece type, slowest first', () => {
    const rows = sessionCardStats(reps);
    expect(rows.map((r) => r.key)).toEqual(['N:corner', 'A:edge', 'A:corner']);
    const a = rows.find((r) => r.key === 'A:corner')!;
    expect(a.count).toBe(2);
    expect(a.meanMs).toBe(400);
    expect(a.accuracy).toBe(1);
    const n = rows.find((r) => r.key === 'N:corner')!;
    expect(n.misses).toBe(1);
    expect(n.accuracy).toBe(0.5);
    expect(n.worstMs).toBe(1500);
  });

  it('flags weak rows on accuracy or latency', () => {
    const rows = sessionCardStats(reps);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    expect(isWeakSessionRow(byKey.get('A:corner')!, CRITERIA)).toBe(false);
    expect(isWeakSessionRow(byKey.get('A:edge')!, CRITERIA)).toBe(true); // slow
    expect(isWeakSessionRow(byKey.get('N:corner')!, CRITERIA)).toBe(true); // slow + wrong
  });

  it('lists the misses newest first', () => {
    const missed = missedReps(reps);
    expect(missed).toHaveLength(1);
    expect(missed[0].letter).toBe('N');
  });

  it('is empty for an empty session', () => {
    expect(sessionCardStats([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Session records
// ---------------------------------------------------------------------------

describe('sessionRecordFrom', () => {
  it('writes the pool out in full, not just the preset', () => {
    const record = sessionRecordFrom('sticker-recognition', config({ preset: 'a-l' }));
    expect(record.preset).toBe('a-l');
    expect(record.letters).toBe('ABCDEFGHIJKL');
  });

  it('expands a custom pool to the letters it actually parsed to', () => {
    const record = sessionRecordFrom(
      'sticker-recognition',
      config({ preset: 'custom', custom: 'k, r; b' }),
    );
    expect(record.letters).toBe('BKR');
  });

  it('records the effective answer mode, so a solved cube never claims targets', () => {
    const record = sessionRecordFrom(
      'sticker-recognition',
      config({ cube: 'solved', answer: 'target' }),
    );
    expect(record.cube).toBe('solved');
    expect(record.answer).toBe('position');
  });

  it('keeps the answer mode on a scrambled cube — the case reps cannot show', () => {
    const record = sessionRecordFrom(
      'no-derivation',
      config({ cube: 'scrambled', answer: 'target' }),
    );
    expect(record.answer).toBe('target');
  });

  it('carries the whole setup, endless included', () => {
    const record = sessionRecordFrom(
      'reverse-recognition',
      config({ pieceType: 'mixed', weakOnly: true, weighted: false, count: null }),
    );
    expect(record).toMatchObject({
      mode: 'reverse-recognition',
      scope: 'mixed',
      weakOnly: true,
      weighted: false,
      count: null,
    });
  });

  it('omits the drill-specific fields a drill does not have', () => {
    const record = sessionRecordFrom('sticker-recognition', config());
    expect('snapMs' in record).toBe(false);
    expect('deadlineMs' in record).toBe(false);
    expect('instantMs' in record).toBe(false);
  });

  it("keeps snap's null deadline, which is a setting rather than an absence", () => {
    const record = sessionRecordFrom('snap', config(), { deadlineMs: null, snapMs: 400 });
    expect('deadlineMs' in record).toBe(true);
    expect(record.deadlineMs).toBeNull();
    expect(record.snapMs).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Latency buckets
// ---------------------------------------------------------------------------

describe('latency bucketing', () => {
  it('scales with the target', () => {
    const buckets = latencyBuckets(500);
    expect(buckets).toHaveLength(5);
    expect(buckets[0].max).toBe(500);
    expect(buckets[3].max).toBe(1500);
    expect(buckets[4].max).toBeNull();
  });

  it('places latencies in the right bucket, boundaries inclusive of max', () => {
    expect(latencyBucketIndex(100, 500)).toBe(0);
    expect(latencyBucketIndex(500, 500)).toBe(0);
    expect(latencyBucketIndex(501, 500)).toBe(1);
    expect(latencyBucketIndex(750, 500)).toBe(1);
    expect(latencyBucketIndex(1000, 500)).toBe(2);
    expect(latencyBucketIndex(1500, 500)).toBe(3);
    expect(latencyBucketIndex(9000, 500)).toBe(4);
  });

  it('never divides by a zero target', () => {
    expect(latencyBucketIndex(10, 0)).toBe(4);
    expect(latencyBuckets(0)).toHaveLength(5);
  });

  it('counts a distribution', () => {
    const counts = bucketCounts([200, 400, 600, 1200, 5000], 500);
    expect(counts).toEqual([2, 1, 0, 1, 1]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(5);
  });
});
