/**
 * =============================================================================
 * Dashboard computations
 * =============================================================================
 *
 * Pure. Turns the four log stores into metric rows, milestone rows and today's
 * session log.
 *
 * Two ideas do all the work:
 *
 * 1. **A range picks three sample sets, not one.** `current` (what the big
 *    number shows), `previous` (what the delta compares against) and
 *    `deltaBasis` (what the delta measures). They coincide for `Today` and
 *    `Last N`; for `All time` the big number is the lifetime aggregate while
 *    the delta honestly compares the 2nd half against the 1st.
 * 2. **A milestone is scanned, not remembered.** "First achieved" is recovered
 *    by replaying history — a rolling window for recognition medians, single
 *    attempts for memo times — so no extra storage is needed and the answer is
 *    always consistent with the logs that exist right now.
 */

import type { MemoLog, PairLog, RecognitionLog, TraceLog } from '../../storage';
import {
  formatMs,
  formatPercent,
  isTimedPairRep,
  localDayKey,
  mean,
  median,
  movingAverage,
  secPerTarget,
  tail,
} from '../../analytics';
import { traceSamples } from '../Bottleneck/bottleneck';

// ---------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------

/** How much history the dashboard shows. */
export type RangeId = 'today' | 'last10' | 'last25' | 'all';

/** Selectable ranges, in display (and number-key) order. */
export const RANGES: readonly { id: RangeId; label: string; size: number | null }[] = [
  { id: 'today', label: 'Today', size: null },
  { id: 'last10', label: 'Last 10', size: 10 },
  { id: 'last25', label: 'Last 25', size: 25 },
  { id: 'all', label: 'All time', size: null },
];

/** How many recent attempts a milestone's consistency is judged on. */
export const CONSISTENCY_WINDOW = 10;

/** Rolling window for the recognition-median milestones. */
export const RECOGNITION_MILESTONE_WINDOW = 20;

/**
 * Recognition median goals, in ms — TYPED, so the keyboard tax is inside them.
 * 1000ms is the benchmark (see `analytics/benchmarks`); the two below it are
 * nice rather than required, and are worth far less than the tracing ladder.
 */
export const RECOGNITION_MILESTONES: readonly number[] = [1000, 750, 500];

/** How many traces a tracing milestone is judged over. */
export const TRACE_MILESTONE_WINDOW = 5;

/**
 * Tracing pace goals, in seconds per target.
 *
 * This is the ladder that matters once recognition is on target: it covers
 * finding the next piece, reading its sticker, recognising the letter and
 * moving your eyes on — the thing memo actually is, rather than how fast one
 * letter can be typed.
 */
export const TRACE_MILESTONES: readonly number[] = [1.5, 1.2, 1.0, 0.8];

/** Full-memo goals, in seconds. */
export const MEMO_MILESTONES: readonly number[] = [60, 45, 40, 35, 30, 25];

/** Below this many samples a delta is noise, so we do not show one. */
const MIN_DELTA_SAMPLES = 3;

// ---------------------------------------------------------------------------
// Sample selection
// ---------------------------------------------------------------------------

/** The three sample sets a range implies. */
export interface RangeSlices<T> {
  current: T[];
  previous: T[];
  deltaBasis: T[];
  /** What the delta is comparing against, for the UI caption. */
  deltaLabel: string;
}

function dayKeyOffset(now: Date, days: number): string {
  const d = new Date(now.getTime());
  d.setDate(d.getDate() + days);
  return localDayKey(d.toISOString());
}

/**
 * Split a chronological log list into current / previous / delta-basis for a
 * range. Never throws; empty input gives empty slices.
 */
export function sliceForRange<T extends { timestamp: string }>(
  logs: readonly T[],
  range: RangeId,
  now: Date = new Date(),
): RangeSlices<T> {
  if (range === 'today') {
    const today = dayKeyOffset(now, 0);
    const yesterday = dayKeyOffset(now, -1);
    const current = logs.filter((l) => localDayKey(l.timestamp) === today);
    const previous = logs.filter((l) => localDayKey(l.timestamp) === yesterday);
    return { current, previous, deltaBasis: current, deltaLabel: 'vs yesterday' };
  }

  if (range === 'all') {
    const all = [...logs];
    const half = Math.floor(all.length / 2);
    return {
      current: all,
      previous: all.slice(0, half),
      deltaBasis: all.slice(half),
      deltaLabel: '2nd half vs 1st',
    };
  }

  const size = RANGES.find((r) => r.id === range)?.size ?? 10;
  const current = tail(logs, size);
  const previous = logs.slice(Math.max(0, logs.length - size * 2), Math.max(0, logs.length - size));
  return { current, previous, deltaBasis: current, deltaLabel: `vs previous ${size}` };
}

// ---------------------------------------------------------------------------
// Metric rows
// ---------------------------------------------------------------------------

/** What a metric is measured in — decides its formatting. */
export type MetricUnit = 'ms' | 'sec-per-target' | 'rate' | 'count';

/** One row of the dashboard. */
export interface MetricRow {
  id: string;
  label: string;
  /** Aggregate over `current`, or `null` when there is nothing to aggregate. */
  value: number | null;
  valueText: string;
  unit: MetricUnit;
  /** Aggregate over `previous`, or `null`. */
  previous: number | null;
  /** `deltaBasis − previous`, or `null` when either side is too thin. */
  delta: number | null;
  deltaText: string;
  /** True when the delta moves the right way. `null` when there is no delta. */
  improved: boolean | null;
  deltaLabel: string;
  /** Series for the sparkline, oldest first. */
  trend: number[];
  sampleSize: number;
  /** `'down'` for times (lower is better), `'up'` for rates and counts. */
  goodDirection: 'up' | 'down';
  /** Shown instead of a number when there is no data. */
  emptyHint: string;
  /** Where the empty state sends you. */
  link: { path: string; params: Record<string, string | number | boolean> };
}

function formatValue(value: number, unit: MetricUnit): string {
  switch (unit) {
    case 'ms':
      return formatMs(value);
    case 'sec-per-target':
      return `${value.toFixed(2)}s`;
    case 'rate':
      return formatPercent(value);
    default:
      return String(Math.round(value));
  }
}

function formatDelta(delta: number, unit: MetricUnit): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±';
  const magnitude = Math.abs(delta);
  switch (unit) {
    case 'ms':
      return `${sign}${formatMs(magnitude)}`;
    case 'sec-per-target':
      return `${sign}${magnitude.toFixed(2)}s`;
    case 'rate':
      return `${sign}${formatPercent(magnitude)}`;
    default:
      return `${sign}${Math.round(magnitude)}`;
  }
}

/** Options for {@link buildMetric}. */
export interface MetricSpec<T extends { timestamp: string }> {
  id: string;
  label: string;
  logs: readonly T[];
  /** Per-record value; return `null` to exclude the record entirely. */
  valueFn: (log: T) => number | null;
  /** How to reduce a sample list. Default: median. */
  aggregate?: (values: number[]) => number;
  unit: MetricUnit;
  goodDirection: 'up' | 'down';
  emptyHint: string;
  link: { path: string; params: Record<string, string | number | boolean> };
}

/** Build one metric row for a range. */
export function buildMetric<T extends { timestamp: string }>(
  spec: MetricSpec<T>,
  range: RangeId,
  now: Date = new Date(),
): MetricRow {
  const { valueFn, aggregate = median, unit, goodDirection } = spec;
  const usable = spec.logs.filter((l) => valueFn(l) !== null);
  const slices = sliceForRange(usable, range, now);

  const values = (list: readonly T[]) =>
    list.map(valueFn).filter((v): v is number => v !== null && Number.isFinite(v));

  const currentValues = values(slices.current);
  const previousValues = values(slices.previous);
  const basisValues = values(slices.deltaBasis);

  const value = currentValues.length > 0 ? aggregate(currentValues) : null;
  const previous = previousValues.length >= MIN_DELTA_SAMPLES ? aggregate(previousValues) : null;
  const basis = basisValues.length >= MIN_DELTA_SAMPLES ? aggregate(basisValues) : null;
  const delta = previous !== null && basis !== null ? basis - previous : null;

  // Day-buckets are only meaningful for the all-time view; everything else is
  // short enough that per-attempt is the honest picture.
  const trendSource =
    range === 'all' ? dayAverages(slices.current, valueFn) : currentValues;

  return {
    id: spec.id,
    label: spec.label,
    value,
    valueText: value === null ? '–' : formatValue(value, unit),
    unit,
    previous,
    delta,
    deltaText: delta === null ? '' : formatDelta(delta, unit),
    improved: delta === null ? null : goodDirection === 'down' ? delta < 0 : delta > 0,
    deltaLabel: slices.deltaLabel,
    trend: trendSource.length > 1 ? tail(movingAverage(trendSource, 3), 40) : trendSource,
    sampleSize: currentValues.length,
    goodDirection,
    emptyHint: spec.emptyHint,
    link: spec.link,
  };
}

/** Mean per local day, chronological — the all-time sparkline. */
function dayAverages<T extends { timestamp: string }>(
  logs: readonly T[],
  valueFn: (log: T) => number | null,
): number[] {
  const byDay = new Map<string, number[]>();
  for (const log of logs) {
    const v = valueFn(log);
    if (v === null || !Number.isFinite(v)) continue;
    const key = localDayKey(log.timestamp);
    if (!key) continue;
    const list = byDay.get(key);
    if (list) list.push(v);
    else byDay.set(key, [v]);
  }
  return [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, values]) => mean(values));
}

// ---------------------------------------------------------------------------
// The metric set
// ---------------------------------------------------------------------------

/** Everything the dashboard needs. */
export interface DashboardInput {
  recognitionLogs: readonly RecognitionLog[];
  pairLogs: readonly PairLog[];
  traceLogs: readonly TraceLog[];
  memoLogs: readonly MemoLog[];
  range?: RangeId;
  now?: Date;
}

/** Trace logs reduced to one sec/target sample each, keeping the timestamp. */
function tracePoints(logs: readonly TraceLog[]): { timestamp: string; secPerTarget: number }[] {
  const { corner, edge } = traceSamples(logs);
  return [...corner, ...edge]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .map((s) => ({ timestamp: s.timestamp, secPerTarget: s.secPerTarget }));
}

/** The metric rows, in display order. */
export function buildMetrics(input: DashboardInput): MetricRow[] {
  const { recognitionLogs, pairLogs, traceLogs, memoLogs } = input;
  const range = input.range ?? 'last25';
  const now = input.now ?? new Date();

  const sticker = recognitionLogs.filter((l) => l.mode === 'sticker-recognition');
  const fullMemos = memoLogs.filter((l) => l.scope === 'full');

  const rows: MetricRow[] = [
    buildMetric(
      {
        id: 'corner-recognition',
        label: 'Corner recognition',
        logs: sticker.filter((l) => l.pieceType === 'corner'),
        valueFn: (l) => l.latencyMs,
        unit: 'ms',
        goodDirection: 'down',
        emptyHint: 'No corner sticker reps yet',
        link: { path: '/sticker-recognition', params: { type: 'corner', count: 30 } },
      },
      range,
      now,
    ),
    buildMetric(
      {
        id: 'edge-recognition',
        label: 'Edge recognition',
        logs: sticker.filter((l) => l.pieceType === 'edge'),
        valueFn: (l) => l.latencyMs,
        unit: 'ms',
        goodDirection: 'down',
        emptyHint: 'No edge sticker reps yet',
        link: { path: '/sticker-recognition', params: { type: 'edge', count: 30 } },
      },
      range,
      now,
    ),
    buildMetric(
      {
        id: 'tracing',
        label: 'Tracing',
        logs: tracePoints(traceLogs),
        valueFn: (p) => p.secPerTarget,
        unit: 'sec-per-target',
        goodDirection: 'down',
        emptyHint: 'No traces yet',
        link: { path: '/tracing', params: { type: 'edge', count: 5 } },
      },
      range,
      now,
    ),
    buildMetric(
      {
        id: 'pair-retrieval',
        label: 'Pair retrieval',
        logs: pairLogs,
        // Reps on a pair with no word were never clocked — see
        // `isTimedPairRep`. Their zeros would read as instant retrievals.
        valueFn: (l) => (isTimedPairRep(l) ? l.latencyMs : null),
        unit: 'ms',
        goodDirection: 'down',
        emptyHint: 'No pair reps yet',
        link: { path: '/letter-pairs', params: { count: 15, mode: 'pair-to-word' } },
      },
      range,
      now,
    ),
    buildMetric(
      {
        id: 'memo-time',
        label: 'Full memo',
        logs: fullMemos,
        valueFn: (l) => (l.totalMemoTimeMs > 0 ? l.totalMemoTimeMs : null),
        unit: 'ms',
        goodDirection: 'down',
        emptyHint: 'No full memos yet',
        link: { path: '/memo', params: { type: 'mixed', count: 3 } },
      },
      range,
      now,
    ),
    buildMetric(
      {
        id: 'memo-accuracy',
        label: 'Perfect recall',
        logs: memoLogs,
        valueFn: (l) => (l.perfectRecall ? 1 : 0),
        aggregate: mean,
        unit: 'rate',
        goodDirection: 'up',
        emptyHint: 'No memo attempts yet',
        link: { path: '/accuracy-sets', params: { count: 10 } },
      },
      range,
      now,
    ),
  ];

  rows.push(repsTodayMetric(input, now));
  return rows;
}

/**
 * Reps today across every store. Always day-based, whatever the range —
 * "how much work did I do" only makes sense per day.
 */
export function repsTodayMetric(input: DashboardInput, now: Date = new Date()): MetricRow {
  const all: { timestamp: string }[] = [
    ...input.recognitionLogs,
    ...input.pairLogs,
    ...input.traceLogs,
    ...input.memoLogs,
  ];
  const today = dayKeyOffset(now, 0);
  const yesterday = dayKeyOffset(now, -1);
  const todayCount = all.filter((l) => localDayKey(l.timestamp) === today).length;
  const yesterdayCount = all.filter((l) => localDayKey(l.timestamp) === yesterday).length;

  const perDay = new Map<string, number>();
  for (const log of all) {
    const key = localDayKey(log.timestamp);
    if (!key) continue;
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  const trend = [...perDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, n]) => n);

  const delta = yesterdayCount > 0 ? todayCount - yesterdayCount : null;

  return {
    id: 'reps-today',
    label: 'Reps today',
    value: todayCount,
    valueText: String(todayCount),
    unit: 'count',
    previous: yesterdayCount > 0 ? yesterdayCount : null,
    delta,
    deltaText: delta === null ? '' : formatDelta(delta, 'count'),
    improved: delta === null ? null : delta > 0,
    deltaLabel: 'vs yesterday',
    trend: tail(trend, 14),
    sampleSize: todayCount,
    goodDirection: 'up',
    emptyHint: 'Nothing logged today',
    link: { path: '/sticker-recognition', params: { type: 'mixed', count: 30 } },
  };
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

/** One goal, and how close you are to owning it. */
export interface Milestone {
  id: string;
  /** e.g. `'< 0.75s'`. */
  label: string;
  /** What has to be true, e.g. `'median of last 20 reps'`. */
  basis: string;
  /** ISO timestamp of the first attempt that achieved it, or `null`. */
  achievedAt: string | null;
  /** Share of the last {@link CONSISTENCY_WINDOW} evaluations that met it. */
  consistency: number | null;
  /** Whether the most recent evaluation meets it. */
  met: boolean;
}

/**
 * Rolling medians over a chronological latency list: one value per position
 * from `window - 1` onwards. Shorter input gives an empty list.
 */
export function rollingMedians(values: readonly number[], window: number): number[] {
  if (window <= 0 || values.length < window) return [];
  const out: number[] = [];
  for (let i = window - 1; i < values.length; i++) {
    out.push(median(values.slice(i - window + 1, i + 1)));
  }
  return out;
}

/**
 * Recognition milestones: median of the last {@link RECOGNITION_MILESTONE_WINDOW}
 * sticker-recognition reps, under each threshold.
 */
export function recognitionMilestones(logs: readonly RecognitionLog[]): Milestone[] {
  const reps = logs.filter((l) => l.mode === 'sticker-recognition');
  const latencies = reps.map((l) => l.latencyMs);
  const medians = rollingMedians(latencies, RECOGNITION_MILESTONE_WINDOW);
  // medians[i] ends at reps[i + window - 1].
  const recent = tail(medians, CONSISTENCY_WINDOW);

  return RECOGNITION_MILESTONES.map((threshold) => {
    const firstIndex = medians.findIndex((m) => m < threshold);
    const achievedAt =
      firstIndex === -1
        ? null
        : (reps[firstIndex + RECOGNITION_MILESTONE_WINDOW - 1]?.timestamp ?? null);
    return {
      id: `recognition-${threshold}`,
      label: `< ${formatMs(threshold)}`,
      basis: `median of last ${RECOGNITION_MILESTONE_WINDOW} reps`,
      achievedAt,
      consistency:
        recent.length === 0 ? null : recent.filter((m) => m < threshold).length / recent.length,
      met: medians.length > 0 && medians[medians.length - 1] < threshold,
    };
  });
}

/**
 * Tracing milestones: median seconds per target over the last
 * {@link TRACE_MILESTONE_WINDOW} traces, under each threshold.
 *
 * Only correct traces count. A fast trace with the wrong answer is not a pace,
 * it is a guess, and letting it into the ladder would reward hurrying.
 */
export function traceMilestones(logs: readonly TraceLog[]): Milestone[] {
  const traces = logs.filter((l) => l.correct && l.targetCount > 0 && l.totalTimeMs > 0);
  const paces = traces.map((l) => secPerTarget(l.targetCount, l.totalTimeMs));
  const medians = rollingMedians(paces, TRACE_MILESTONE_WINDOW);
  const recent = tail(medians, CONSISTENCY_WINDOW);

  return TRACE_MILESTONES.map((threshold) => {
    const firstIndex = medians.findIndex((m) => m < threshold);
    const achievedAt =
      firstIndex === -1
        ? null
        : (traces[firstIndex + TRACE_MILESTONE_WINDOW - 1]?.timestamp ?? null);
    return {
      id: `trace-${threshold}`,
      label: `< ${threshold.toFixed(2)}s/target`,
      basis: `median of last ${TRACE_MILESTONE_WINDOW} correct traces`,
      achievedAt,
      consistency:
        recent.length === 0 ? null : recent.filter((m) => m < threshold).length / recent.length,
      met: medians.length > 0 && medians[medians.length - 1] < threshold,
    };
  });
}

/** Full-memo milestones: a single attempt under the time, with perfect recall. */
export function memoMilestones(logs: readonly MemoLog[]): Milestone[] {
  const attempts = logs.filter((l) => l.scope === 'full' && l.totalMemoTimeMs > 0);
  const recent = tail(attempts, CONSISTENCY_WINDOW);

  return MEMO_MILESTONES.map((seconds) => {
    const meets = (l: MemoLog) => l.perfectRecall && l.totalMemoTimeMs <= seconds * 1000;
    const first = attempts.find(meets);
    return {
      id: `memo-${seconds}`,
      label: `< ${seconds}s`,
      basis: 'one attempt, perfect recall',
      achievedAt: first?.timestamp ?? null,
      consistency:
        recent.length === 0 ? null : recent.filter(meets).length / recent.length,
      met: recent.length > 0 && meets(recent[recent.length - 1]),
    };
  });
}

// ---------------------------------------------------------------------------
// Session log
// ---------------------------------------------------------------------------

/** One line of today's session log. */
export interface SessionLogRow {
  id: string;
  timestamp: string;
  /** `'HH:MM'`, local. */
  clock: string;
  mode: MemoLog['mode'];
  scope: MemoLog['scope'];
  totalMemoTimeMs: number;
  recallAccuracy: number;
  perfectRecall: boolean;
  targetCount: number;
  errors: string[];
}

/** Today's memo attempts, most recent first, capped. */
export function sessionLog(
  logs: readonly MemoLog[],
  now: Date = new Date(),
  limit = 20,
): SessionLogRow[] {
  const today = dayKeyOffset(now, 0);
  return logs
    .filter((l) => localDayKey(l.timestamp) === today)
    .slice()
    .reverse()
    .slice(0, limit)
    .map((l) => {
      const d = new Date(l.timestamp);
      const pad = (n: number) => String(n).padStart(2, '0');
      return {
        id: l.id,
        timestamp: l.timestamp,
        clock: Number.isNaN(d.getTime()) ? '--:--' : `${pad(d.getHours())}:${pad(d.getMinutes())}`,
        mode: l.mode,
        scope: l.scope,
        totalMemoTimeMs: l.totalMemoTimeMs,
        recallAccuracy: l.recallAccuracy,
        perfectRecall: l.perfectRecall,
        targetCount: l.cornerTargetCount + l.edgeTargetCount,
        errors: l.errors ?? [],
      };
    });
}
