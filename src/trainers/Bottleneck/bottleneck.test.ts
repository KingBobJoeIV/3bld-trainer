import { describe, expect, it } from 'vitest';
import type { MemoLog, PairLog, RecognitionLog, Settings, TraceLog } from '../../storage';
import { DEFAULT_SETTINGS } from '../../storage';
import {
  MIN_SAMPLES,
  analyzeBottlenecks,
  applyWindow,
  classifyError,
  errorBreakdown,
  lettersParamOf,
  recallSeverity,
  slowestTargets,
  statusFromSeverity,
  traceSamples,
} from './bottleneck';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NOW = new Date('2026-08-07T12:00:00.000Z');

/** ISO timestamp `minutesAgo` before NOW. */
function at(minutesAgo: number): string {
  return new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
}

let seq = 0;
function id(): string {
  seq += 1;
  return `id-${seq}`;
}

function recog(
  letter: string,
  pieceType: 'corner' | 'edge',
  latencyMs: number,
  correct = true,
  timestamp = at(10),
): RecognitionLog {
  return {
    id: id(),
    timestamp,
    mode: 'sticker-recognition',
    pieceType,
    letter: letter as RecognitionLog['letter'],
    latencyMs,
    correct,
  };
}

function pair(
  p: string,
  latencyMs: number,
  correct: boolean | null = true,
  hadAssociation = true,
  timestamp = at(10),
): PairLog {
  return { id: id(), timestamp, pair: p, direction: 'pair-to-word', latencyMs, correct, hadAssociation };
}

function trace(over: Partial<TraceLog>): TraceLog {
  return {
    id: id(),
    timestamp: at(10),
    scramble: "R U R' U'",
    pieceType: 'corner',
    targets: 'KRBT',
    cornerTargets: 'KRBT',
    edgeTargets: '',
    answer: 'KRBT',
    correct: true,
    accuracy: 1,
    totalTimeMs: 4000,
    targetCount: 4,
    cycleBreaks: 0,
    ...over,
  };
}

function memo(over: Partial<MemoLog>): MemoLog {
  return {
    id: id(),
    timestamp: at(10),
    mode: 'memo',
    scope: 'full',
    scramble: "R U R' U'",
    cornerTargets: 'KRBT',
    edgeTargets: 'DGJWLP',
    cornerTargetCount: 4,
    edgeTargetCount: 6,
    cornerMemoTimeMs: 12_000,
    edgeMemoTimeMs: 18_000,
    totalMemoTimeMs: 30_000,
    retentionDelaySec: 20,
    recallAnswer: 'KRBT DGJWLP',
    recallAccuracy: 1,
    perfectRecall: true,
    errors: [],
    ...over,
  };
}

// Pinned rather than taken from the defaults: these cases assert exact
// severities (median / target), so they must not move when the shipped target
// does. The default is now the 1.0s typed benchmark — see analytics/benchmarks.
const settings: Settings = { ...DEFAULT_SETTINGS, recognitionTargetMs: 500 };

/** 4 slow letters + 4 fast letters, 3 reps each. */
function edgeRecognitionLogs(): RecognitionLog[] {
  const out: RecognitionLog[] = [];
  for (const letter of ['N', 'Q', 'S', 'W']) {
    for (let i = 0; i < 3; i++) out.push(recog(letter, 'edge', 1200));
  }
  for (const letter of ['A', 'B', 'C', 'D']) {
    for (let i = 0; i < 3; i++) out.push(recog(letter, 'edge', 400));
  }
  return out;
}

// ---------------------------------------------------------------------------

describe('statusFromSeverity', () => {
  it('maps the shared severity scale onto the traffic light', () => {
    expect(statusFromSeverity(0.5)).toBe('good');
    expect(statusFromSeverity(1)).toBe('good');
    expect(statusFromSeverity(1.0001)).toBe('warn');
    expect(statusFromSeverity(1.5)).toBe('warn');
    expect(statusFromSeverity(1.51)).toBe('needs-work');
    expect(statusFromSeverity(Number.NaN)).toBe('insufficient');
  });
});

describe('applyWindow', () => {
  const logs = [
    { timestamp: new Date('2026-08-05T10:00:00Z').toISOString() },
    { timestamp: new Date('2026-08-06T10:00:00Z').toISOString() },
    { timestamp: NOW.toISOString() },
  ];

  it('keeps everything for "all"', () => {
    expect(applyWindow(logs, 'all', NOW)).toHaveLength(3);
  });

  it('keeps only the current local day for "today"', () => {
    const today = applyWindow(logs, 'today', NOW);
    expect(today).toHaveLength(1);
    expect(today[0].timestamp).toBe(NOW.toISOString());
  });

  it('takes the trailing N for a sized window', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ timestamp: at(60 - i), n: i }));
    expect(applyWindow(many, 'last25', NOW)).toHaveLength(25);
    expect(applyWindow(many, 'last50', NOW)).toHaveLength(50);
    expect(applyWindow(many, 'last25', NOW)[0].n).toBe(35);
  });
});

describe('recognition card', () => {
  const base = {
    pairLogs: [],
    traceLogs: [],
    memoLogs: [],
    dictionary: {},
    settings,
    window: 'all' as const,
    now: NOW,
  };

  it('names the slow letters in the user-requested style', () => {
    const report = analyzeBottlenecks({ ...base, recognitionLogs: edgeRecognitionLogs() });
    const card = report.cards.find((c) => c.id === 'edge-recognition')!;

    expect(card.status).toBe('needs-work'); // median 800ms vs 500ms target = 1.6x
    expect(card.value).toBe(800);
    expect(card.headline).toBe('Edge recognition: letters N, Q, S, W average 1.20s');
    expect(card.evidence[0]).toContain('Median 0.80s over 24 reps');
  });

  it('deep-links the exact slow letters', () => {
    const report = analyzeBottlenecks({ ...base, recognitionLogs: edgeRecognitionLogs() });
    const card = report.cards.find((c) => c.id === 'edge-recognition')!;

    expect(card.link.path).toBe('/sticker-recognition');
    expect(card.link.params).toEqual({ type: 'edge', letters: 'NQSW', count: 30 });
    expect(card.link.hash).toBe('#/sticker-recognition?type=edge&letters=NQSW&count=30');
    expect(lettersParamOf(card)).toContain('N');
  });

  it('is GOOD when the median is on target', () => {
    const logs = Array.from({ length: 20 }, () => recog('A', 'corner', 400));
    const report = analyzeBottlenecks({ ...base, recognitionLogs: logs });
    const card = report.cards.find((c) => c.id === 'corner-recognition')!;
    expect(card.status).toBe('good');
    expect(card.severity).toBeCloseTo(0.8);
  });

  it('refuses to invent numbers below the sample floor', () => {
    const logs = Array.from({ length: MIN_SAMPLES - 1 }, () => recog('A', 'corner', 3000));
    const report = analyzeBottlenecks({ ...base, recognitionLogs: logs });
    const card = report.cards.find((c) => c.id === 'corner-recognition')!;

    expect(card.status).toBe('insufficient');
    expect(card.value).toBeNull();
    expect(card.valueText).toBe('–');
    expect(card.recommendation).toMatch(/^Not enough data/);
    expect(card.link.hash).toBe('#/sticker-recognition?type=corner&count=20');
    expect(report.ranked.map((c) => c.id)).not.toContain('corner-recognition');
  });
});

describe('traceSamples', () => {
  it('reduces a corner-only trace to seconds per target', () => {
    const { corner, edge } = traceSamples([
      trace({ totalTimeMs: 8000, cornerTargets: 'KRBT', targetCount: 4 }),
    ]);
    expect(corner).toHaveLength(1);
    expect(corner[0].secPerTarget).toBe(2);
    expect(edge).toHaveLength(0);
  });

  it('splits a full trace by perTargetMs when it lines up', () => {
    const { corner, edge } = traceSamples([
      trace({
        pieceType: 'full',
        cornerTargets: 'KR',
        edgeTargets: 'DGJW',
        targets: 'KR | DGJW',
        targetCount: 6,
        totalTimeMs: 10_000,
        // corners fast (500 each), edges slow (2250 each)
        perTargetMs: [500, 500, 2250, 2250, 2250, 2250],
      }),
    ]);
    expect(corner[0].secPerTarget).toBe(0.5);
    expect(edge[0].secPerTarget).toBe(2.25);
  });

  it('falls back to a proportional split without perTargetMs', () => {
    const { corner, edge } = traceSamples([
      trace({
        pieceType: 'full',
        cornerTargets: 'KR',
        edgeTargets: 'DGJW',
        targetCount: 6,
        totalTimeMs: 12_000,
      }),
    ]);
    // Proportional: every target gets the same 2s.
    expect(corner[0].secPerTarget).toBe(2);
    expect(edge[0].secPerTarget).toBe(2);
  });

  it('ignores degenerate logs instead of dividing by zero', () => {
    const { corner, edge } = traceSamples([
      trace({ totalTimeMs: 0 }),
      trace({ pieceType: 'full', cornerTargets: '', edgeTargets: '', targetCount: 0 }),
    ]);
    expect(corner).toHaveLength(0);
    expect(edge).toHaveLength(0);
  });
});

describe('slowestTargets', () => {
  it('aggregates perTargetMs by letter, worst first', () => {
    const logs = [
      trace({ cornerTargets: 'KRB', targetCount: 3, perTargetMs: [400, 3000, 500] }),
      trace({ cornerTargets: 'KRB', targetCount: 3, perTargetMs: [500, 3400, 400] }),
    ];
    const worst = slowestTargets(logs, 'corner');
    expect(worst[0].label).toBe('R');
    expect(worst[0].meanMs).toBe(3200);
    expect(worst[0].count).toBe(2);
  });

  it('reads the edge half of a full trace', () => {
    const logs = [
      trace({
        pieceType: 'full',
        cornerTargets: 'KR',
        edgeTargets: 'DG',
        targetCount: 4,
        perTargetMs: [100, 100, 100, 5000],
      }),
      trace({
        pieceType: 'full',
        cornerTargets: 'KR',
        edgeTargets: 'DG',
        targetCount: 4,
        perTargetMs: [100, 100, 100, 5000],
      }),
    ];
    const worst = slowestTargets(logs, 'edge');
    expect(worst[0].label).toBe('G');
    expect(worst[0].meanMs).toBe(5000);
  });
});

describe('tracing card thresholds', () => {
  const base = {
    recognitionLogs: [],
    pairLogs: [],
    memoLogs: [],
    dictionary: {},
    settings,
    window: 'all' as const,
    now: NOW,
  };

  function edgeTraces(secPerTarget: number): TraceLog[] {
    return Array.from({ length: 6 }, () =>
      trace({
        pieceType: 'edge',
        cornerTargets: '',
        edgeTargets: 'DGJWLP',
        targets: 'DGJWLP',
        targetCount: 6,
        totalTimeMs: secPerTarget * 6 * 1000,
      }),
    );
  }

  it('is GOOD at or under 1.0s per target', () => {
    const report = analyzeBottlenecks({ ...base, traceLogs: edgeTraces(0.9) });
    expect(report.cards.find((c) => c.id === 'edge-tracing')!.status).toBe('good');
  });

  it('is WARN between 1.0 and 1.5s per target', () => {
    const report = analyzeBottlenecks({ ...base, traceLogs: edgeTraces(1.4) });
    expect(report.cards.find((c) => c.id === 'edge-tracing')!.status).toBe('warn');
  });

  it('is NEEDS WORK above 1.5s per target', () => {
    const report = analyzeBottlenecks({ ...base, traceLogs: edgeTraces(2) });
    const card = report.cards.find((c) => c.id === 'edge-tracing')!;
    expect(card.status).toBe('needs-work');
    expect(card.severity).toBeCloseTo(2);
    expect(card.link.hash).toBe('#/tracing?type=edge&count=5');
  });
});

describe('pair retrieval card', () => {
  const base = {
    recognitionLogs: [],
    traceLogs: [],
    memoLogs: [],
    settings,
    window: 'all' as const,
    now: NOW,
  };

  it('reports the share of drilled pairs with no association', () => {
    const logs = [
      // Five timed reps: the unencoded ones are not timed, so they cannot
      // carry the card past its minimum sample on their own.
      ...Array.from({ length: 5 }, () => pair('KR', 800, true, true)),
      ...Array.from({ length: 5 }, () => pair('DG', 2400, true, false)),
    ];
    const report = analyzeBottlenecks({
      ...base,
      pairLogs: logs,
      dictionary: {
        KR: { pair: 'KR', word: 'kangaroo', createdAt: at(999), updatedAt: at(999) },
      },
    });
    const card = report.cards.find((c) => c.id === 'pair-retrieval')!;
    expect(card.evidence.some((e) => e.includes('50%') && e.includes('no association'))).toBe(true);
    expect(card.worst[0].key).toBe('DG');
    expect(card.link.hash).toBe('#/letter-pairs?weak=1&count=15&mode=pair-to-word');
  });

  it('is GOOD when the median is inside the pair target', () => {
    const logs = Array.from({ length: 10 }, () => pair('KR', 700));
    const report = analyzeBottlenecks({
      ...base,
      pairLogs: logs,
      dictionary: { KR: { pair: 'KR', word: 'kangaroo', createdAt: at(999), updatedAt: at(999) } },
    });
    expect(report.cards.find((c) => c.id === 'pair-retrieval')!.status).toBe('good');
  });

  it('ignores directions that are not retrieval', () => {
    const logs = Array.from({ length: 10 }, () => ({ ...pair('KR', 5000), direction: 'word-to-pair' as const }));
    const report = analyzeBottlenecks({ ...base, pairLogs: logs, dictionary: {} });
    expect(report.cards.find((c) => c.id === 'pair-retrieval')!.status).toBe('insufficient');
  });
});

describe('recall classification', () => {
  it('classifies the error vocabulary', () => {
    expect(classifyError('corner target B missing')).toBe('missing');
    expect(classifyError('edge pair DG swapped with WL')).toBe('swapped');
    expect(classifyError('edge pair DG recalled as DB')).toBe('substituted');
    expect(classifyError('extra target at the end')).toBe('extra');
    expect(classifyError('something else entirely')).toBe('other');
  });

  it('ranks error families by frequency', () => {
    const logs = [
      memo({ errors: ['B missing', 'C missing'] }),
      memo({ errors: ['DG recalled as DB'] }),
      memo({ errors: ['K missing'] }),
    ];
    expect(errorBreakdown(logs)).toEqual([
      { kind: 'missing', count: 3 },
      { kind: 'substituted', count: 1 },
    ]);
  });

  it('maps perfect-recall rate onto the shared severity scale', () => {
    expect(recallSeverity(1)).toBe(0);
    expect(recallSeverity(0.95)).toBe(1);
    expect(recallSeverity(0.85)).toBeCloseTo(1.5);
    expect(recallSeverity(0.5)).toBeGreaterThan(1.5);
  });

  it('flags a shaky recall rate and names the dominant error', () => {
    const logs = [
      ...Array.from({ length: 7 }, () => memo({})),
      ...Array.from({ length: 3 }, () =>
        memo({ perfectRecall: false, recallAccuracy: 0.8, errors: ['corner target B missing'] }),
      ),
    ];
    const report = analyzeBottlenecks({
      recognitionLogs: [],
      pairLogs: [],
      traceLogs: [],
      memoLogs: logs,
      dictionary: {},
      settings,
      window: 'all',
      now: NOW,
    });
    const card = report.cards.find((c) => c.id === 'recall')!;
    expect(card.status).toBe('needs-work'); // 70% perfect
    expect(card.headline).toContain('dropped targets');
    expect(card.link.hash).toBe('#/accuracy-sets?count=10');
  });
});

describe('memo overall card', () => {
  it('splits corner and edge memo time', () => {
    const logs = Array.from({ length: 6 }, () =>
      memo({ cornerMemoTimeMs: 10_000, edgeMemoTimeMs: 30_000, totalMemoTimeMs: 40_000 }),
    );
    const report = analyzeBottlenecks({
      recognitionLogs: [],
      pairLogs: [],
      traceLogs: [],
      memoLogs: logs,
      dictionary: {},
      settings,
      window: 'all',
      now: NOW,
    });
    const card = report.cards.find((c) => c.id === 'memo-overall')!;
    expect(card.value).toBe(40_000);
    expect(card.headline).toContain('edge memo is the slower half');
    expect(card.evidence.some((e) => e.includes('4.00s per target'))).toBe(true);
  });
});

describe('analyzeBottlenecks ranking', () => {
  it('puts the worst-scoring skill first and exposes it as `top`', () => {
    const report = analyzeBottlenecks({
      recognitionLogs: edgeRecognitionLogs(), // 1.6x target
      pairLogs: Array.from({ length: 10 }, () => pair('KR', 1100)), // 1.1x target
      traceLogs: [],
      memoLogs: [],
      dictionary: { KR: { pair: 'KR', word: 'kangaroo', createdAt: at(999), updatedAt: at(999) } },
      settings,
      window: 'all',
      now: NOW,
    });

    expect(report.ranked[0].id).toBe('edge-recognition');
    expect(report.ranked[1].id).toBe('pair-retrieval');
    expect(report.top!.id).toBe('edge-recognition');
    expect(report.insufficient.map((c) => c.id)).toContain('memo-overall');
    expect(report.totalSamples).toBe(34);
  });

  it('has no bottleneck at all when there is no data', () => {
    const report = analyzeBottlenecks({
      recognitionLogs: [],
      pairLogs: [],
      traceLogs: [],
      memoLogs: [],
      dictionary: {},
      settings,
      window: 'all',
      now: NOW,
    });
    expect(report.top).toBeNull();
    expect(report.ranked).toHaveLength(0);
    expect(report.insufficient).toHaveLength(7);
    expect(report.cards.every((c) => c.value === null)).toBe(true);
  });

  it('reports the best skill as `top` when everything is on target', () => {
    const report = analyzeBottlenecks({
      recognitionLogs: Array.from({ length: 10 }, () => recog('A', 'corner', 300)),
      pairLogs: [],
      traceLogs: [],
      memoLogs: [],
      dictionary: {},
      settings,
      window: 'all',
      now: NOW,
    });
    expect(report.top!.status).toBe('good');
  });
});
