import { describe, expect, it } from 'vitest';
import type {
  MemoLog,
  PairLog,
  RecognitionLog,
  Settings,
  TraceLog,
  WeakPairEntry,
} from '../../storage';
import { DEFAULT_SETTINGS } from '../../storage';
import type { PlanInput } from './plan';
import {
  ACCURACY_WEIGHT,
  FAILURE_WEIGHT,
  LATENCY_WEIGHT,
  MAX_PLAN_ITEMS,
  buildPlan,
  latencyTerm,
  planRepCount,
  scoreOf,
} from './plan';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NOW = new Date('2026-08-07T12:00:00.000Z');
const settings: Settings = { ...DEFAULT_SETTINGS };

let seq = 0;
function id(): string {
  seq += 1;
  return `p-${seq}`;
}

function recog(
  letter: string,
  pieceType: 'corner' | 'edge',
  latencyMs: number,
  correct = true,
): RecognitionLog {
  return {
    id: id(),
    timestamp: NOW.toISOString(),
    mode: 'sticker-recognition',
    pieceType,
    letter: letter as RecognitionLog['letter'],
    latencyMs,
    correct,
  };
}

function pairLog(p: string, latencyMs: number, correct: boolean | null = true): PairLog {
  return {
    id: id(),
    timestamp: NOW.toISOString(),
    pair: p,
    direction: 'pair-to-word',
    latencyMs,
    correct,
    hadAssociation: true,
  };
}

function trace(over: Partial<TraceLog> = {}): TraceLog {
  return {
    id: id(),
    timestamp: NOW.toISOString(),
    scramble: "R U R'",
    pieceType: 'edge',
    targets: 'DGJWLP',
    cornerTargets: '',
    edgeTargets: 'DGJWLP',
    answer: 'DGJWLP',
    correct: true,
    accuracy: 1,
    totalTimeMs: 6000,
    targetCount: 6,
    cycleBreaks: 0,
    ...over,
  };
}

function memo(over: Partial<MemoLog> = {}): MemoLog {
  return {
    id: id(),
    timestamp: NOW.toISOString(),
    mode: 'memo',
    scope: 'full',
    scramble: "R U R'",
    cornerTargets: 'KRBT',
    edgeTargets: 'DGJWLP',
    cornerTargetCount: 4,
    edgeTargetCount: 6,
    cornerMemoTimeMs: 10_000,
    edgeMemoTimeMs: 20_000,
    totalMemoTimeMs: 30_000,
    retentionDelaySec: 20,
    recallAnswer: 'KRBT DGJWLP',
    recallAccuracy: 1,
    perfectRecall: true,
    errors: [],
    ...over,
  };
}

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    recognitionLogs: [],
    pairLogs: [],
    traceLogs: [],
    memoLogs: [],
    dictionary: {},
    weakQueue: [],
    settings,
    now: NOW,
    ...over,
  };
}

/** 3 slow-but-correct corner letters: pure latency pressure. */
function slowCorners(): RecognitionLog[] {
  const out: RecognitionLog[] = [];
  for (const letter of ['A', 'B', 'C']) {
    for (let i = 0; i < 5; i++) out.push(recog(letter, 'corner', 2000, true));
  }
  return out;
}

/** 2 fast-but-wrong edge letters: pure failure pressure. */
function missedEdges(): RecognitionLog[] {
  const out: RecognitionLog[] = [];
  for (const letter of ['N', 'Q']) {
    for (let i = 0; i < 6; i++) out.push(recog(letter, 'edge', 300, i % 2 === 0));
  }
  return out;
}

// ---------------------------------------------------------------------------

describe('scoring primitives', () => {
  it('normalises latency overshoot to 0..1', () => {
    expect(latencyTerm(500, 500)).toBe(0);
    expect(latencyTerm(750, 500)).toBeCloseTo(0.5);
    expect(latencyTerm(1000, 500)).toBe(1);
    expect(latencyTerm(9000, 500)).toBe(1); // clamped
    expect(latencyTerm(200, 500)).toBe(0); // faster than target is not negative
    expect(latencyTerm(500, 0)).toBe(0); // no target, no signal
  });

  it('weights recent failures heaviest', () => {
    expect(FAILURE_WEIGHT).toBeGreaterThan(ACCURACY_WEIGHT);
    expect(ACCURACY_WEIGHT).toBeGreaterThan(LATENCY_WEIGHT);

    const allFailures = scoreOf({ failures: 1, accuracy: 0, latency: 0 });
    const allLatency = scoreOf({ failures: 0, accuracy: 0, latency: 1 });
    const allAccuracy = scoreOf({ failures: 0, accuracy: 1, latency: 0 });
    expect(allFailures).toBeGreaterThan(allAccuracy);
    expect(allAccuracy).toBeGreaterThan(allLatency);
    expect(scoreOf({ failures: 0, accuracy: 0, latency: 0 })).toBe(0);
  });

  it('clamps out-of-range parts instead of trusting them', () => {
    expect(scoreOf({ failures: 5, accuracy: -2, latency: Number.NaN })).toBe(FAILURE_WEIGHT);
  });
});

describe('prioritisation', () => {
  it('ranks a failing skill above a merely slow one', () => {
    const plan = buildPlan(
      input({ recognitionLogs: [...slowCorners(), ...missedEdges()] }),
    );
    expect(plan.items.map((i) => i.kind)).toEqual(['edge-recognition', 'corner-recognition']);
    expect(plan.items[0].parts.failures).toBeCloseTo(0.5);
    expect(plan.items[0].parts.latency).toBe(0);
    expect(plan.items[1].parts.failures).toBe(0);
    expect(plan.items[1].parts.latency).toBe(1);
  });

  it('puts a broken recall above everything else', () => {
    const plan = buildPlan(
      input({
        recognitionLogs: slowCorners(),
        memoLogs: Array.from({ length: 5 }, () =>
          memo({ perfectRecall: false, recallAccuracy: 0.6, totalMemoTimeMs: 75_000 }),
        ),
      }),
    );
    expect(plan.items[0].kind).toBe('memo');
    expect(plan.items[0].parts.failures).toBe(1);
  });

  it('caps the plan at five items', () => {
    const plan = buildPlan(
      input({
        recognitionLogs: [...slowCorners(), ...missedEdges()],
        pairLogs: Array.from({ length: 6 }, () => pairLog('KR', 2400, false)),
        traceLogs: [
          ...Array.from({ length: 4 }, () => trace({ totalTimeMs: 18_000 })),
          ...Array.from({ length: 4 }, () =>
            trace({ pieceType: 'corner', cornerTargets: 'KRBT', edgeTargets: '', targetCount: 4, totalTimeMs: 12_000 }),
          ),
        ],
        memoLogs: Array.from({ length: 5 }, () => memo({ perfectRecall: false, recallAccuracy: 0.5 })),
      }),
    );
    expect(plan.items).toHaveLength(MAX_PLAN_ITEMS);
    expect(plan.skipped.some((s) => s.why.includes('below the top 5'))).toBe(true);
    // Scores are monotonically non-increasing.
    const scores = plan.items.map((i) => i.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('honours an explicit maxItems', () => {
    const plan = buildPlan(
      input({ recognitionLogs: [...slowCorners(), ...missedEdges()], maxItems: 1 }),
    );
    expect(plan.items).toHaveLength(1);
  });
});

describe('the plan shrinks when the data does not justify an item', () => {
  it('is empty with no data at all, and says why for every skill', () => {
    const plan = buildPlan(input());
    expect(plan.items).toEqual([]);
    expect(plan.skipped).toHaveLength(6);
    expect(plan.skipped.map((s) => s.kind).sort()).toEqual([
      'corner-recognition',
      'corner-tracing',
      'edge-recognition',
      'edge-tracing',
      'memo',
      'pairs',
    ]);
    expect(plan.skipped.every((s) => s.why.length > 0)).toBe(true);
    expect(planRepCount(plan)).toBe(0);
  });

  it('skips corner stickers when every corner letter is on target', () => {
    const clean = Array.from({ length: 20 }, () => recog('A', 'corner', 350));
    const plan = buildPlan(input({ recognitionLogs: [...clean, ...missedEdges()] }));
    expect(plan.items.map((i) => i.kind)).toEqual(['edge-recognition']);
    expect(plan.skipped.find((s) => s.kind === 'corner-recognition')!.why).toBe(
      'no corner letter is off target right now',
    );
  });

  it('skips tracing that is already under 1.0s per target', () => {
    const plan = buildPlan(input({ traceLogs: Array.from({ length: 5 }, () => trace()) }));
    expect(plan.items).toEqual([]);
    expect(plan.skipped.find((s) => s.kind === 'edge-tracing')!.why).toContain('already on target');
  });

  it('skips memo that is fast and perfect', () => {
    const plan = buildPlan(input({ memoLogs: Array.from({ length: 5 }, () => memo()) }));
    expect(plan.skipped.find((s) => s.kind === 'memo')!.why).toContain('already on target');
  });

  it('will not judge a skill on one or two reps', () => {
    const plan = buildPlan(
      input({
        recognitionLogs: [recog('A', 'corner', 9000, false), recog('B', 'corner', 9000, false)],
        memoLogs: [memo({ perfectRecall: false, recallAccuracy: 0 })],
      }),
    );
    expect(plan.items).toEqual([]);
    expect(plan.skipped.find((s) => s.kind === 'corner-recognition')!.why).toBe(
      'only 2 corner reps logged',
    );
    expect(plan.skipped.find((s) => s.kind === 'memo')!.why).toBe('only 1 memo attempts logged');
  });
});

describe('plan items', () => {
  it('describes weak stickers with real numbers and a preconfigured link', () => {
    const logs: RecognitionLog[] = [];
    for (const letter of ['N', 'Q', 'S']) {
      for (let i = 0; i < 5; i++) logs.push(recog(letter, 'edge', 1300, i < 4));
    }
    const plan = buildPlan(input({ recognitionLogs: logs }));
    const item = plan.items[0];

    expect(item.kind).toBe('edge-recognition');
    expect(item.title).toBe('20 reps — weak edge stickers');
    expect(item.reps).toBe(20);
    expect(item.reason).toBe('N, Q, S avg 1.30s, 80% last 15');
    expect(item.link.path).toBe('/sticker-recognition');
    expect(item.link.params).toEqual({ type: 'edge', letters: 'NQS', count: 20 });
    expect(item.link.hash).toBe('#/sticker-recognition?type=edge&letters=NQS&count=20');
  });

  it('pulls in the weak-pair queue even without failing pair reps', () => {
    const queue: WeakPairEntry[] = [
      { pair: 'KR', addedAt: NOW.toISOString(), reason: 'manual', resolvedAt: null },
      { pair: 'DG', addedAt: NOW.toISOString(), reason: 'failed', resolvedAt: null },
    ];
    const plan = buildPlan(input({ weakQueue: queue }));
    const item = plan.items.find((i) => i.kind === 'pairs')!;

    expect(item.title).toBe('15 reps — weak letter pairs');
    expect(item.reps).toBe(15);
    expect(item.detail).toBe('KR, DG');
    expect(item.reason).toContain('2 in the weak queue');
    expect(item.link.hash).toBe('#/letter-pairs?weak=1&count=15&mode=pair-to-word');
  });

  it('counts pairs with no association as the weakest kind of weak', () => {
    const logs = Array.from({ length: 4 }, () => pairLog('WL', 600));
    const plan = buildPlan(input({ pairLogs: logs, dictionary: {} }));
    const item = plan.items.find((i) => i.kind === 'pairs')!;
    expect(item.reason).toContain('1 with no word');
    expect(item.parts.failures).toBe(0);
  });

  it('links tracing and memo work at the right drills', () => {
    const plan = buildPlan(
      input({
        traceLogs: Array.from({ length: 4 }, () => trace({ totalTimeMs: 18_000 })),
        memoLogs: Array.from({ length: 4 }, () =>
          memo({ perfectRecall: false, recallAccuracy: 0.9, totalMemoTimeMs: 90_000 }),
        ),
      }),
    );
    expect(plan.items.find((i) => i.kind === 'edge-tracing')!.link.hash).toBe(
      '#/tracing?type=edge&count=5',
    );
    expect(plan.items.find((i) => i.kind === 'memo')!.link.hash).toBe(
      '#/memo?type=mixed&count=3',
    );
    expect(planRepCount(plan)).toBe(8);
  });

  it('stamps the generation time so the UI can show plan age', () => {
    const plan = buildPlan(input({ recognitionLogs: missedEdges() }));
    expect(plan.generatedAt).toBe(NOW.toISOString());
  });
});
