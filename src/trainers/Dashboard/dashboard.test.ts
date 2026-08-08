import { describe, expect, it } from 'vitest';
import type { MemoLog, RecognitionLog, TraceLog } from '../../storage';
import {
  CONSISTENCY_WINDOW,
  buildMetric,
  buildMetrics,
  memoMilestones,
  recognitionMilestones,
  rollingMedians,
  sessionLog,
  sliceForRange,
  traceMilestones,
} from './dashboard';

// ---------------------------------------------------------------------------
// Fixtures — local-time dates, so `localDayKey` behaves the same everywhere.
// ---------------------------------------------------------------------------

const NOW = new Date(2026, 7, 7, 12, 0, 0);
const TODAY = (h = 10) => new Date(2026, 7, 7, h, 0, 0).toISOString();
const YESTERDAY = (h = 10) => new Date(2026, 7, 6, h, 0, 0).toISOString();
const LAST_WEEK = (h = 10) => new Date(2026, 7, 1, h, 0, 0).toISOString();

let seq = 0;
function id(): string {
  seq += 1;
  return `d-${seq}`;
}

function recog(latencyMs: number, timestamp = TODAY(), pieceType: 'corner' | 'edge' = 'corner'): RecognitionLog {
  return {
    id: id(),
    timestamp,
    mode: 'sticker-recognition',
    pieceType,
    letter: 'A',
    latencyMs,
    correct: true,
  };
}

function memo(over: Partial<MemoLog> = {}): MemoLog {
  return {
    id: id(),
    timestamp: TODAY(),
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

// ---------------------------------------------------------------------------

describe('sliceForRange', () => {
  const logs = [
    { timestamp: LAST_WEEK() },
    { timestamp: YESTERDAY(9) },
    { timestamp: YESTERDAY(10) },
    { timestamp: TODAY(9) },
    { timestamp: TODAY(11) },
  ];

  it('compares today against yesterday', () => {
    const s = sliceForRange(logs, 'today', NOW);
    expect(s.current).toHaveLength(2);
    expect(s.previous).toHaveLength(2);
    expect(s.deltaBasis).toBe(s.current);
    expect(s.deltaLabel).toBe('vs yesterday');
  });

  it('compares the last N against the N before them', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ timestamp: TODAY(), n: i }));
    const s = sliceForRange(many, 'last10', NOW);
    expect(s.current.map((x) => x.n)).toEqual([15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
    expect(s.previous.map((x) => x.n)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(s.deltaLabel).toBe('vs previous 10');
  });

  it('shows the lifetime aggregate but compares halves for all time', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ timestamp: TODAY(), n: i }));
    const s = sliceForRange(many, 'all', NOW);
    expect(s.current).toHaveLength(6);
    expect(s.previous.map((x) => x.n)).toEqual([0, 1, 2]);
    expect(s.deltaBasis.map((x) => x.n)).toEqual([3, 4, 5]);
    expect(s.deltaLabel).toBe('2nd half vs 1st');
  });

  it('survives an empty list', () => {
    const s = sliceForRange([], 'all', NOW);
    expect(s.current).toEqual([]);
    expect(s.previous).toEqual([]);
  });
});

describe('buildMetric', () => {
  const spec = {
    id: 'x',
    label: 'X',
    valueFn: (l: RecognitionLog) => l.latencyMs,
    unit: 'ms' as const,
    goodDirection: 'down' as const,
    emptyHint: 'nothing yet',
    link: { path: '/sticker-recognition', params: {} },
  };

  it('calls a drop in latency an improvement', () => {
    const logs = [
      ...Array.from({ length: 10 }, () => recog(1000, YESTERDAY())),
      ...Array.from({ length: 10 }, () => recog(600)),
    ];
    const row = buildMetric({ ...spec, logs }, 'today', NOW);
    expect(row.value).toBe(600);
    expect(row.valueText).toBe('0.60s');
    expect(row.previous).toBe(1000);
    expect(row.delta).toBe(-400);
    expect(row.deltaText).toBe('−0.40s');
    expect(row.improved).toBe(true);
  });

  it('calls a rise in latency a regression', () => {
    const logs = [
      ...Array.from({ length: 10 }, () => recog(600, YESTERDAY())),
      ...Array.from({ length: 10 }, () => recog(900)),
    ];
    const row = buildMetric({ ...spec, logs }, 'today', NOW);
    expect(row.delta).toBe(300);
    expect(row.improved).toBe(false);
  });

  it('refuses a delta when the previous period is too thin', () => {
    const logs = [recog(600, YESTERDAY()), ...Array.from({ length: 5 }, () => recog(600))];
    const row = buildMetric({ ...spec, logs }, 'today', NOW);
    expect(row.previous).toBeNull();
    expect(row.delta).toBeNull();
    expect(row.improved).toBeNull();
    expect(row.deltaText).toBe('');
  });

  it('reports no value at all rather than a zero', () => {
    const row = buildMetric({ ...spec, logs: [] }, 'today', NOW);
    expect(row.value).toBeNull();
    expect(row.valueText).toBe('–');
    expect(row.sampleSize).toBe(0);
    expect(row.emptyHint).toBe('nothing yet');
  });

  it('buckets the all-time trend by day', () => {
    const logs = [
      ...Array.from({ length: 4 }, () => recog(1000, LAST_WEEK())),
      ...Array.from({ length: 4 }, () => recog(800, YESTERDAY())),
      ...Array.from({ length: 4 }, () => recog(600, TODAY())),
    ];
    const row = buildMetric({ ...spec, logs }, 'all', NOW);
    expect(row.trend).toHaveLength(3); // three days, not twelve attempts
  });
});

describe('buildMetrics', () => {
  it('produces one row per headline metric, including reps today', () => {
    const rows = buildMetrics({
      recognitionLogs: [recog(500), recog(500, TODAY(), 'edge')],
      pairLogs: [],
      traceLogs: [],
      memoLogs: [memo()],
      range: 'today',
      now: NOW,
    });
    expect(rows.map((r) => r.id)).toEqual([
      'corner-recognition',
      'edge-recognition',
      'tracing',
      'pair-retrieval',
      'memo-time',
      'memo-accuracy',
      'reps-today',
    ]);
    expect(rows.find((r) => r.id === 'reps-today')!.value).toBe(3);
    expect(rows.find((r) => r.id === 'memo-accuracy')!.valueText).toBe('100%');
    expect(rows.find((r) => r.id === 'tracing')!.value).toBeNull();
  });
});

describe('rollingMedians', () => {
  it('emits one median per full window', () => {
    expect(rollingMedians([1, 2, 3, 4, 5], 3)).toEqual([2, 3, 4]);
  });

  it('emits nothing when there is not a full window yet', () => {
    expect(rollingMedians([1, 2], 3)).toEqual([]);
    expect(rollingMedians([], 20)).toEqual([]);
  });
});

function trace(secPerTarget: number, correct = true, timestamp = TODAY()): TraceLog {
  const targetCount = 10;
  return {
    id: id(),
    timestamp,
    scramble: "R U R'",
    pieceType: 'corner',
    targets: 'KRBTNFDGJW',
    cornerTargets: 'KRBTNFDGJW',
    edgeTargets: '',
    answer: 'KRBTNFDGJW',
    correct,
    accuracy: correct ? 1 : 0.5,
    totalTimeMs: secPerTarget * 1000 * targetCount,
    targetCount,
    cycleBreaks: 1,
  };
}

describe('tracing milestones', () => {
  it('needs five traces before it says anything', () => {
    for (const stone of traceMilestones(Array.from({ length: 4 }, () => trace(0.5)))) {
      expect(stone.met).toBe(false);
      expect(stone.achievedAt).toBeNull();
      expect(stone.consistency).toBeNull();
    }
  });

  it('reads a 10-target trace in 8s as 0.8s per target', () => {
    const stones = traceMilestones(Array.from({ length: 5 }, () => trace(0.8)));
    // 0.80 is not < 0.80, but it clears every rung above it.
    expect(stones.find((s) => s.id === 'trace-0.8')!.met).toBe(false);
    expect(stones.find((s) => s.id === 'trace-1')!.met).toBe(true);
    expect(stones.find((s) => s.id === 'trace-1.2')!.met).toBe(true);
  });

  it('ignores traces that were wrong — a fast wrong trace is not a pace', () => {
    const stones = traceMilestones([
      ...Array.from({ length: 5 }, () => trace(0.2, false)),
      ...Array.from({ length: 5 }, () => trace(1.4)),
    ]);
    expect(stones.find((s) => s.id === 'trace-1')!.met).toBe(false);
    expect(stones.find((s) => s.id === 'trace-1.5')!.met).toBe(true);
  });
});

describe('recognition milestones', () => {
  it('has no achievement and no consistency before 20 reps', () => {
    const stones = recognitionMilestones(Array.from({ length: 19 }, () => recog(300)));
    for (const stone of stones) {
      expect(stone.achievedAt).toBeNull();
      expect(stone.consistency).toBeNull();
      expect(stone.met).toBe(false);
    }
  });

  it('stamps the first attempt whose rolling median crossed the line', () => {
    // 20 slow reps, then 20 fast ones. The median crosses 0.5s once 11 of the
    // last 20 are fast, i.e. at rep index 30.
    const slow = Array.from({ length: 20 }, (_, i) => recog(1200, new Date(2026, 7, 7, 8, i).toISOString()));
    const fast = Array.from({ length: 20 }, (_, i) => recog(400, new Date(2026, 7, 7, 9, i).toISOString()));
    const reps = [...slow, ...fast];

    const stones = recognitionMilestones(reps);
    const sub500 = stones.find((s) => s.id === 'recognition-500')!;
    expect(sub500.achievedAt).toBe(reps[30].timestamp);
    expect(sub500.met).toBe(true);
    expect(sub500.consistency).toBe(1);

    const sub1000 = stones.find((s) => s.id === 'recognition-1000')!;
    expect(sub1000.achievedAt).not.toBeNull();
    expect(new Date(sub1000.achievedAt!).getTime()).toBeLessThan(
      new Date(sub500.achievedAt!).getTime(),
    );
  });

  it('reports partial consistency honestly', () => {
    // Alternating blocks so only some of the last 10 windows meet 0.5s.
    const reps = [
      ...Array.from({ length: 20 }, () => recog(400)),
      ...Array.from({ length: 10 }, () => recog(1400)),
    ];
    const sub500 = recognitionMilestones(reps).find((s) => s.id === 'recognition-500')!;
    expect(sub500.consistency).toBeGreaterThan(0);
    expect(sub500.consistency).toBeLessThan(1);
    expect(sub500.met).toBe(false);
    expect(sub500.achievedAt).not.toBeNull(); // it WAS achieved, earlier
  });

  it('ignores reverse-recognition reps', () => {
    const reps = Array.from({ length: 25 }, () => ({
      ...recog(200),
      mode: 'reverse-recognition' as const,
    }));
    expect(recognitionMilestones(reps)[0].consistency).toBeNull();
  });
});

describe('memo milestones', () => {
  it('needs a perfect recall, not just a fast time', () => {
    const logs = [
      memo({ totalMemoTimeMs: 24_000, perfectRecall: false, recallAccuracy: 0.8 }),
      memo({ totalMemoTimeMs: 41_000, perfectRecall: true }),
    ];
    const stones = memoMilestones(logs);
    expect(stones.find((s) => s.id === 'memo-25')!.achievedAt).toBeNull();
    expect(stones.find((s) => s.id === 'memo-45')!.achievedAt).toBe(logs[1].timestamp);
    expect(stones.find((s) => s.id === 'memo-45')!.consistency).toBe(0.5);
    expect(stones.find((s) => s.id === 'memo-45')!.met).toBe(true);
  });

  it('judges consistency on the last 10 attempts only', () => {
    const logs = [
      ...Array.from({ length: 10 }, () => memo({ totalMemoTimeMs: 20_000 })),
      ...Array.from({ length: CONSISTENCY_WINDOW }, () => memo({ totalMemoTimeMs: 70_000 })),
    ];
    const sub30 = memoMilestones(logs).find((s) => s.id === 'memo-30')!;
    expect(sub30.achievedAt).toBe(logs[0].timestamp);
    expect(sub30.consistency).toBe(0);
    expect(sub30.met).toBe(false);
  });

  it('has nothing to say without full memos', () => {
    const stones = memoMilestones([memo({ scope: 'corner' })]);
    expect(stones.every((s) => s.achievedAt === null && s.consistency === null)).toBe(true);
  });
});

describe('session log', () => {
  it('shows today only, most recent first, capped', () => {
    const logs = [
      memo({ timestamp: YESTERDAY() }),
      ...Array.from({ length: 25 }, (_, i) =>
        memo({ timestamp: new Date(2026, 7, 7, 9, i).toISOString(), totalMemoTimeMs: 30_000 + i }),
      ),
    ];
    const rows = sessionLog(logs, NOW, 20);
    expect(rows).toHaveLength(20);
    expect(rows[0].totalMemoTimeMs).toBe(30_024); // newest first
    expect(rows[0].clock).toBe('09:24');
    expect(rows.every((r) => r.timestamp !== logs[0].timestamp)).toBe(true);
    expect(rows[0].targetCount).toBe(10);
  });

  it('is empty on a fresh day', () => {
    expect(sessionLog([memo({ timestamp: YESTERDAY() })], NOW)).toEqual([]);
  });
});
