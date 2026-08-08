/**
 * =============================================================================
 * Bottleneck analysis — "why is my memo slow?"
 * =============================================================================
 *
 * Pure computation. No React, no storage access, no `Date.now()` unless you
 * pass it in. Everything here is unit-tested in `bottleneck.test.ts`.
 *
 * The model: every sub-skill of a 3BLD memo produces one {@link SkillCard} with
 *
 *   - a headline metric in its natural unit,
 *   - a `severity` normalised so that **1.0 is exactly on target** and
 *     **1.5 is the WARN/NEEDS WORK boundary**, for every skill alike,
 *   - concrete evidence lines built from real numbers,
 *   - one deep link that drills precisely the thing that is slow.
 *
 * Ranking the cards by `severity` therefore compares apples with apples: a
 * recognition median of 2× target ranks above a tracing median of 1.2× target.
 *
 * Skills with fewer than {@link MIN_SAMPLES} reps get `status: 'insufficient'`
 * and are never ranked — we say what to go do instead of inventing a number.
 */

import type { PieceType } from '../../cube';
import type {
  MemoLog,
  PairAssociation,
  PairLog,
  RecognitionLog,
  Settings,
  TraceLog,
} from '../../storage';
import {
  TRACE_GOAL_SEC_PER_TARGET,
  derivationShare,
  formatMs,
  formatPercent,
  isTimedPairRep,
  keyboardFloor,
  splitSentence,
  localDayKey,
  mean,
  median,
  movingAverage,
  perLetterStats,
  perPairStats,
  tail,
} from '../../analytics';
import { buildHash } from '../../app/router';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Below this many reps a skill is "not enough data" rather than a number. */
export const MIN_SAMPLES = 5;

/** How many reps the default window covers. */
export const DEFAULT_WINDOW_SIZE = 50;

/**
 * Tracing target, seconds per target. Re-exported from `analytics/benchmarks`,
 * which is where the whole benchmark ladder is written down.
 */
export const TRACE_TARGET_SEC_PER_TARGET = TRACE_GOAL_SEC_PER_TARGET;

/** Perfect-recall rate that counts as GOOD. */
export const RECALL_GOOD_RATE = 0.95;
/** Perfect-recall rate at the WARN / NEEDS WORK boundary. */
export const RECALL_WARN_RATE = 0.85;

/** Letters need at least this many reps before we accuse them of being slow. */
const MIN_LETTER_ATTEMPTS = 3;

/** How many worst-offenders to list per card. */
const WORST_LIMIT = 5;

/** Pair drills that measure retrieval speed (word-to-pair is a different skill). */
const RETRIEVAL_DIRECTIONS: readonly PairLog['direction'][] = [
  'pair-to-word',
  'rapid',
  'encoding',
];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** How much recent history a report covers. */
export type WindowId = 'today' | 'last25' | 'last50' | 'all';

/** The selectable windows, in display (and number-key) order. */
export const WINDOWS: readonly { id: WindowId; label: string; size: number | null }[] = [
  { id: 'today', label: 'Today', size: null },
  { id: 'last25', label: 'Last 25', size: 25 },
  { id: 'last50', label: 'Last 50', size: DEFAULT_WINDOW_SIZE },
  { id: 'all', label: 'All time', size: null },
];

/** Every skill the memo is made of. */
export type SkillId =
  | 'corner-recognition'
  | 'edge-recognition'
  | 'corner-tracing'
  | 'edge-tracing'
  | 'pair-retrieval'
  | 'recall'
  | 'memo-overall';

/** Traffic light for a skill. */
export type SkillStatus = 'good' | 'warn' | 'needs-work' | 'insufficient';

/** A preconfigured drill to launch. */
export interface DeepLink {
  /** Button text. */
  label: string;
  /** Route path, e.g. `'/sticker-recognition'`. */
  path: string;
  /** Query parameters honoured by the target trainer. */
  params: Record<string, string | number | boolean>;
  /** Ready-made `#...` string, for `href` and copy/paste. */
  hash: string;
}

/** One row of a card's "worst offenders" table. */
export interface WorstItem {
  key: string;
  label: string;
  sublabel?: string;
  count: number;
  meanMs: number | null;
  accuracy: number | null;
}

/** Everything the UI needs to render one skill. */
export interface SkillCard {
  id: SkillId;
  /** Human name, e.g. `'Edge recognition'`. */
  label: string;
  status: SkillStatus;
  /** Headline metric in its natural unit; `null` when there is no data. */
  value: number | null;
  /** What `value` means. */
  unit: 'ms' | 'sec-per-target' | 'rate';
  /** Preformatted headline metric, e.g. `'1.24s'`. */
  valueText: string;
  /** Preformatted goal, e.g. `'≤ 0.50s'`. */
  targetText: string;
  /** How many reps the numbers are based on. */
  sampleSize: number;
  /** `value / target`, normalised so 1.0 = on target, 1.5 = WARN boundary. */
  severity: number;
  /** One sentence in the user's requested style. Empty when insufficient. */
  headline: string;
  /** Supporting numbers, one per line. */
  evidence: string[];
  /** What to do about it. */
  recommendation: string;
  /** The drill that fixes it. */
  link: DeepLink;
  /** Recent trend, oldest first, for a `<Sparkline>`. Same unit as `value`. */
  trend: number[];
  /** Slowest letters / pairs / targets behind the headline. */
  worst: WorstItem[];
}

/** Input to {@link analyzeBottlenecks}. */
export interface BottleneckInput {
  recognitionLogs: readonly RecognitionLog[];
  pairLogs: readonly PairLog[];
  traceLogs: readonly TraceLog[];
  memoLogs: readonly MemoLog[];
  dictionary: Readonly<Record<string, PairAssociation>>;
  settings: Settings;
  window?: WindowId;
  /** "Now", for the `today` window. Defaults to the real clock. */
  now?: Date;
}

/** The whole analysis. */
export interface BottleneckReport {
  window: WindowId;
  /** Every skill, in fixed display order. */
  cards: SkillCard[];
  /** Only the skills with enough data, worst first. */
  ranked: SkillCard[];
  /** The current bottleneck (`ranked[0]`), or `null` when nothing qualifies. */
  top: SkillCard | null;
  /** Skills still waiting for data. */
  insufficient: SkillCard[];
  /** Total reps across every store inside the window. */
  totalSamples: number;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Uniform status rule: on target, half again, or worse. */
export function statusFromSeverity(severity: number): SkillStatus {
  if (!Number.isFinite(severity)) return 'insufficient';
  if (severity <= 1) return 'good';
  if (severity <= 1.5) return 'warn';
  return 'needs-work';
}

/** Human label for a status. */
export const STATUS_LABELS: Record<SkillStatus, string> = {
  good: 'GOOD',
  warn: 'WARN',
  'needs-work': 'NEEDS WORK',
  insufficient: 'NO DATA',
};

/**
 * Cut a log list down to the selected window.
 * `today` is a calendar day (local); `lastN` is the trailing N reps of *that*
 * list, so each skill gets its own N.
 */
export function applyWindow<T extends { timestamp: string }>(
  logs: readonly T[],
  window: WindowId,
  now: Date = new Date(),
): T[] {
  if (window === 'all') return [...logs];
  if (window === 'today') {
    const key = localDayKey(now.toISOString());
    return logs.filter((l) => localDayKey(l.timestamp) === key);
  }
  const size = WINDOWS.find((w) => w.id === window)?.size ?? DEFAULT_WINDOW_SIZE;
  return tail(logs, size);
}

function link(
  label: string,
  path: string,
  params: Record<string, string | number | boolean>,
): DeepLink {
  return { label, path, params, hash: buildHash(path, params) };
}

/** Down-sample a series to at most `max` points and smooth it a little. */
function trendOf(values: readonly number[], max = 30): number[] {
  if (values.length === 0) return [];
  const smoothed = movingAverage(values, values.length >= 10 ? 3 : 1);
  return tail(smoothed, max);
}

function joinLetters(letters: readonly string[]): string {
  return letters.join(', ');
}

// ---------------------------------------------------------------------------
// Recognition
// ---------------------------------------------------------------------------

function recognitionCard(
  logs: readonly RecognitionLog[],
  pieceType: PieceType,
  settings: Settings,
  window: WindowId,
  now: Date,
): SkillCard {
  const label = pieceType === 'corner' ? 'Corner recognition' : 'Edge recognition';
  const id: SkillId = pieceType === 'corner' ? 'corner-recognition' : 'edge-recognition';
  const target = settings.recognitionTargetMs;
  const targetText = `≤ ${formatMs(target)}`;
  const floor = keyboardFloor(settings);

  const filtered = logs.filter(
    (l) => l.mode === 'sticker-recognition' && l.pieceType === pieceType,
  );
  const windowed = applyWindow(filtered, window, now);

  if (windowed.length < MIN_SAMPLES) {
    return {
      id,
      label,
      status: 'insufficient',
      value: null,
      unit: 'ms',
      valueText: '–',
      targetText,
      sampleSize: windowed.length,
      severity: Number.NaN,
      headline: '',
      evidence: [`${windowed.length} of ${MIN_SAMPLES} reps needed in this window.`],
      recommendation: `Not enough data — run 20 ${pieceType} sticker reps.`,
      link: link(`Drill ${pieceType} stickers`, '/sticker-recognition', {
        type: pieceType,
        count: 20,
      }),
      trend: [],
      worst: [],
    };
  }

  const latencies = windowed.map((l) => l.latencyMs);
  const med = median(latencies);
  const severity = med / target;
  const accuracy =
    windowed.filter((l) => l.correct).length / windowed.length;

  const stats = perLetterStats(windowed, {
    pieceType,
    mode: 'sticker-recognition',
    recentWindow: windowed.length,
  });
  const ranked = [...stats.entries()]
    .filter(([, s]) => s.count >= MIN_LETTER_ATTEMPTS)
    .sort((a, b) => b[1].recentMeanMs - a[1].recentMeanMs);
  const worstEntries = ranked.slice(0, WORST_LIMIT);
  const offenders = worstEntries.filter(([, s]) => s.recentMeanMs > target);

  const letters = (offenders.length > 0 ? offenders : worstEntries).map(([l]) => l);
  const letterAvg = mean(
    (offenders.length > 0 ? offenders : worstEntries).map(([, s]) => s.recentMeanMs),
  );

  const evidence: string[] = [
    `Median ${formatMs(med)} over ${windowed.length} reps (target ${formatMs(target)}).`,
    // A typed median is skill + keyboard tax. Saying so here stops a perfectly
    // good recognition being chased as if the whole rep were memo.
    `${splitSentence(med, floor)}; only the first part is paid on the cube.`,
  ];
  const derived = derivationShare(latencies);
  if (derived > 0) {
    evidence.push(
      `${formatPercent(derived)} of reps past 1.5s — the line past which an answer was worked out.`,
    );
  }
  if (letters.length > 0) {
    evidence.push(
      `Letters ${joinLetters(letters)} average ${formatMs(letterAvg)}.`,
    );
  }
  if (accuracy < 1) {
    evidence.push(`Accuracy ${formatPercent(accuracy)} over the same reps.`);
  }

  const headline =
    letters.length > 0
      ? `${label}: letters ${joinLetters(letters)} average ${formatMs(letterAvg)}`
      : `${label}: median ${formatMs(med)} vs ${formatMs(target)} target`;

  const letterParam = letters.join('');
  return {
    id,
    label,
    status: statusFromSeverity(severity),
    value: med,
    unit: 'ms',
    valueText: formatMs(med),
    targetText,
    sampleSize: windowed.length,
    severity,
    headline,
    evidence,
    recommendation:
      letters.length > 0
        ? `Drill ${letterParam} on ${pieceType}s until each is under ${formatMs(target)}.`
        : `Keep ${pieceType} recognition reps going; median is the limiter, not any one letter.`,
    link: link(
      letters.length > 0 ? `Drill ${letterParam}` : `Drill ${pieceType} stickers`,
      '/sticker-recognition',
      letters.length > 0
        ? { type: pieceType, letters: letterParam, count: 30 }
        : { type: pieceType, weak: 1, count: 30 },
    ),
    trend: trendOf(latencies),
    worst: worstEntries.map(([letter, s]) => ({
      key: letter,
      label: letter,
      count: s.count,
      meanMs: s.recentMeanMs,
      accuracy: s.recentAccuracy,
    })),
  };
}

// ---------------------------------------------------------------------------
// Tracing
// ---------------------------------------------------------------------------

/** One tracing observation, already reduced to seconds per target. */
export interface TraceSample {
  timestamp: string;
  pieceType: PieceType;
  secPerTarget: number;
}

function countsOf(log: TraceLog): { corner: number; edge: number } {
  const corner =
    log.cornerTargets.length || (log.pieceType === 'corner' ? log.targetCount : 0);
  const edge = log.edgeTargets.length || (log.pieceType === 'edge' ? log.targetCount : 0);
  return { corner, edge };
}

/**
 * Reduce trace logs to per-piece-type seconds/target.
 *
 * `full` reps count towards BOTH corner and edge: split by `perTargetMs` when
 * it lines up with the target list (corners first, then edges), otherwise
 * proportionally by target count.
 */
export function traceSamples(logs: readonly TraceLog[]): {
  corner: TraceSample[];
  edge: TraceSample[];
} {
  const corner: TraceSample[] = [];
  const edge: TraceSample[] = [];

  for (const log of logs) {
    const { corner: nc, edge: ne } = countsOf(log);
    const total = log.totalTimeMs;
    if (!Number.isFinite(total) || total <= 0) continue;

    if (log.pieceType === 'corner') {
      if (nc > 0) corner.push({ timestamp: log.timestamp, pieceType: 'corner', secPerTarget: total / nc / 1000 });
      continue;
    }
    if (log.pieceType === 'edge') {
      if (ne > 0) edge.push({ timestamp: log.timestamp, pieceType: 'edge', secPerTarget: total / ne / 1000 });
      continue;
    }

    // Full trace: split.
    if (nc === 0 && ne === 0) continue;
    let cornerMs: number;
    let edgeMs: number;
    const per = log.perTargetMs;
    if (per && per.length === nc + ne && nc > 0 && ne > 0) {
      cornerMs = per.slice(0, nc).reduce((a, b) => a + b, 0);
      edgeMs = per.slice(nc).reduce((a, b) => a + b, 0);
    } else {
      const share = nc + ne;
      cornerMs = (total * nc) / share;
      edgeMs = (total * ne) / share;
    }
    if (nc > 0) corner.push({ timestamp: log.timestamp, pieceType: 'corner', secPerTarget: cornerMs / nc / 1000 });
    if (ne > 0) edge.push({ timestamp: log.timestamp, pieceType: 'edge', secPerTarget: edgeMs / ne / 1000 });
  }

  return { corner, edge };
}

/** Mean ms per individual target letter, from `perTargetMs`, for one piece type. */
export function slowestTargets(
  logs: readonly TraceLog[],
  pieceType: PieceType,
  minSamples = 2,
): WorstItem[] {
  const byLetter = new Map<string, number[]>();
  for (const log of logs) {
    const per = log.perTargetMs;
    if (!per || per.length === 0) continue;
    const { corner: nc, edge: ne } = countsOf(log);

    let letters = '';
    let offset = 0;
    if (log.pieceType === 'full') {
      if (per.length !== nc + ne) continue;
      letters = pieceType === 'corner' ? log.cornerTargets : log.edgeTargets;
      offset = pieceType === 'corner' ? 0 : nc;
    } else {
      if (log.pieceType !== pieceType) continue;
      letters = pieceType === 'corner' ? log.cornerTargets : log.edgeTargets;
      if (letters.length === 0) letters = log.targets.replace(/[^A-X]/gi, '').toUpperCase();
      if (per.length !== letters.length) continue;
    }

    for (let i = 0; i < letters.length; i++) {
      const ms = per[offset + i];
      if (!Number.isFinite(ms)) continue;
      const key = letters[i].toUpperCase();
      const list = byLetter.get(key);
      if (list) list.push(ms);
      else byLetter.set(key, [ms]);
    }
  }

  return [...byLetter.entries()]
    .filter(([, xs]) => xs.length >= minSamples)
    .map(([letter, xs]) => ({
      key: letter,
      label: letter,
      count: xs.length,
      meanMs: mean(xs),
      accuracy: null,
    }))
    .sort((a, b) => (b.meanMs ?? 0) - (a.meanMs ?? 0))
    .slice(0, WORST_LIMIT);
}

function tracingCard(
  logs: readonly TraceLog[],
  pieceType: PieceType,
  window: WindowId,
  now: Date,
): SkillCard {
  const label = pieceType === 'corner' ? 'Corner tracing' : 'Edge tracing';
  const id: SkillId = pieceType === 'corner' ? 'corner-tracing' : 'edge-tracing';
  const targetText = `≤ ${TRACE_TARGET_SEC_PER_TARGET.toFixed(2)}s/target`;

  const relevant = logs.filter((l) => l.pieceType === pieceType || l.pieceType === 'full');
  const windowed = applyWindow(relevant, window, now);
  const samples = traceSamples(windowed)[pieceType];

  if (samples.length < MIN_SAMPLES) {
    return {
      id,
      label,
      status: 'insufficient',
      value: null,
      unit: 'sec-per-target',
      valueText: '–',
      targetText,
      sampleSize: samples.length,
      severity: Number.NaN,
      headline: '',
      evidence: [`${samples.length} of ${MIN_SAMPLES} traces needed in this window.`],
      recommendation: `Not enough data — trace 5 ${pieceType} scrambles.`,
      link: link(`Trace ${pieceType}s`, '/tracing', { type: pieceType, count: 5 }),
      trend: [],
      worst: [],
    };
  }

  const values = samples.map((s) => s.secPerTarget);
  const med = median(values);
  const severity = med / TRACE_TARGET_SEC_PER_TARGET;
  const worst = slowestTargets(windowed, pieceType);
  const accuracy = mean(windowed.map((l) => l.accuracy));

  const evidence: string[] = [
    `Median ${med.toFixed(2)}s per target over ${samples.length} traces (target ${TRACE_TARGET_SEC_PER_TARGET.toFixed(2)}s).`,
  ];
  if (worst.length > 0) {
    evidence.push(
      `Slowest targets ${joinLetters(worst.map((w) => w.label))} average ${formatMs(mean(worst.map((w) => w.meanMs ?? 0)))}.`,
    );
  }
  if (accuracy < 1) {
    evidence.push(`Trace accuracy ${formatPercent(accuracy)}.`);
  }

  const headline =
    worst.length > 0
      ? `${label}: ${med.toFixed(2)}s per target, worst at ${joinLetters(worst.map((w) => w.label))}`
      : `${label}: ${med.toFixed(2)}s per target vs ${TRACE_TARGET_SEC_PER_TARGET.toFixed(2)}s target`;

  return {
    id,
    label,
    status: statusFromSeverity(severity),
    value: med,
    unit: 'sec-per-target',
    valueText: `${med.toFixed(2)}s/tgt`,
    targetText,
    sampleSize: samples.length,
    severity,
    headline,
    evidence,
    recommendation: `Trace ${pieceType}s only — hunt cycle breaks until you are under ${TRACE_TARGET_SEC_PER_TARGET.toFixed(2)}s per target.`,
    link: link(`Trace ${pieceType}s`, '/tracing', { type: pieceType, count: 5 }),
    trend: trendOf(values),
    worst,
  };
}

// ---------------------------------------------------------------------------
// Pair retrieval
// ---------------------------------------------------------------------------

function hasWord(
  dictionary: Readonly<Record<string, PairAssociation>>,
  pair: string,
): boolean {
  const entry = dictionary[pair];
  return Boolean(entry && entry.word.trim().length > 0);
}

function pairCard(
  logs: readonly PairLog[],
  dictionary: Readonly<Record<string, PairAssociation>>,
  settings: Settings,
  window: WindowId,
  now: Date,
): SkillCard {
  const target = settings.pairTargetMs;
  const targetText = `≤ ${formatMs(target)}`;
  const filtered = logs.filter((l) => RETRIEVAL_DIRECTIONS.includes(l.direction));
  const windowed = applyWindow(filtered, window, now);
  // Retrieval speed can only be measured on pairs that had something to
  // retrieve. Reps on unencoded pairs are counted below (they are the reason
  // for the "write words" recommendation) but never timed.
  const timed = windowed.filter(isTimedPairRep);

  if (timed.length < MIN_SAMPLES) {
    return {
      id: 'pair-retrieval',
      label: 'Pair retrieval',
      status: 'insufficient',
      value: null,
      unit: 'ms',
      valueText: '–',
      targetText,
      sampleSize: timed.length,
      severity: Number.NaN,
      headline: '',
      evidence: [
        `${timed.length} of ${MIN_SAMPLES} timed pair reps needed in this window.`,
        ...(windowed.length > timed.length
          ? [
              `${windowed.length - timed.length} rep${windowed.length - timed.length === 1 ? '' : 's'} were on pairs with no word yet, which are not timed.`,
            ]
          : []),
      ],
      recommendation: 'Not enough data — run 15 pair-to-word reps.',
      link: link('Drill pairs', '/letter-pairs', { count: 15, mode: 'pair-to-word' }),
      trend: [],
      worst: [],
    };
  }

  const latencies = timed.map((l) => l.latencyMs);
  const med = median(latencies);
  const severity = med / target;

  const stats = perPairStats(windowed, { recentWindow: windowed.length });
  const encountered = [...stats.keys()];
  const missing = encountered.filter((p) => !hasWord(dictionary, p));
  const missingRate = encountered.length > 0 ? missing.length / encountered.length : 0;

  const ranked = [...stats.entries()]
    .map(([pair, s]) => ({ pair, s, missing: !hasWord(dictionary, pair) }))
    .sort((a, b) => {
      if (a.missing !== b.missing) return a.missing ? -1 : 1;
      if (a.s.recentAccuracy !== b.s.recentAccuracy) return a.s.recentAccuracy - b.s.recentAccuracy;
      return b.s.recentMeanMs - a.s.recentMeanMs;
    });
  const worstRanked = ranked
    .filter((r) => r.missing || r.s.recentMeanMs > target || r.s.recentAccuracy < 1)
    .slice(0, WORST_LIMIT);

  /** Mean over the ranked pairs that have a time at all — see {@link isTimedPairRep}. */
  const worstMeanMs = mean(
    worstRanked.filter((r) => r.s.recentTimedCount > 0).map((r) => r.s.recentMeanMs),
  );

  const evidence: string[] = [
    `Median ${formatMs(med)} over ${timed.length} timed rep${timed.length === 1 ? '' : 's'} (target ${formatMs(target)}).`,
  ];
  if (worstRanked.length > 0 && worstMeanMs > 0) {
    evidence.push(
      `Weakest pairs ${joinLetters(worstRanked.map((r) => r.pair))} average ${formatMs(worstMeanMs)}.`,
    );
  }
  if (missing.length > 0) {
    evidence.push(
      `${formatPercent(missingRate)} of pairs drilled (${missing.length}/${encountered.length}) have no association yet.`,
    );
  }

  const headline =
    worstRanked.length > 0 && worstMeanMs > 0
      ? `Pair retrieval: pairs ${joinLetters(worstRanked.map((r) => r.pair))} average ${formatMs(worstMeanMs)}`
      : `Pair retrieval: median ${formatMs(med)} vs ${formatMs(target)} target`;

  return {
    id: 'pair-retrieval',
    label: 'Pair retrieval',
    status: statusFromSeverity(severity),
    value: med,
    unit: 'ms',
    valueText: formatMs(med),
    targetText,
    sampleSize: timed.length,
    severity,
    headline,
    evidence,
    recommendation:
      missing.length > 0
        ? `Write words for the ${missing.length} unassigned pair${missing.length === 1 ? '' : 's'}, then drill the weak queue.`
        : `Drill the weak pair queue until median retrieval is under ${formatMs(target)}.`,
    link: link('Drill weak pairs', '/letter-pairs', {
      weak: 1,
      count: 15,
      mode: 'pair-to-word',
    }),
    trend: trendOf(latencies),
    worst: worstRanked.map((r) => ({
      key: r.pair,
      label: r.pair,
      sublabel: r.missing ? 'no association' : dictionary[r.pair]?.word,
      count: r.s.count,
      meanMs: r.s.recentMeanMs,
      accuracy: r.s.recentAccuracy,
    })),
  };
}

// ---------------------------------------------------------------------------
// Recall / retention
// ---------------------------------------------------------------------------

/** The error families we can pick out of a `MemoLog.errors` line. */
export type ErrorKind = 'missing' | 'swapped' | 'substituted' | 'extra' | 'other';

/** Classify one human-readable error string. */
export function classifyError(error: string): ErrorKind {
  const text = error.toLowerCase();
  if (text.includes('missing')) return 'missing';
  if (text.includes('swap')) return 'swapped';
  if (text.includes('recalled as') || text.includes('instead of')) return 'substituted';
  if (text.includes('extra')) return 'extra';
  return 'other';
}

/** Count error families across memo attempts, most common first. */
export function errorBreakdown(
  logs: readonly MemoLog[],
): { kind: ErrorKind; count: number }[] {
  const counts = new Map<ErrorKind, number>();
  for (const log of logs) {
    for (const err of log.errors ?? []) {
      const kind = classifyError(err);
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);
}

const ERROR_LABELS: Record<ErrorKind, string> = {
  missing: 'dropped targets',
  swapped: 'swapped pairs',
  substituted: 'wrong letter recalled',
  extra: 'extra targets',
  other: 'other',
};

/**
 * Map a perfect-recall rate onto the shared severity scale:
 * 95% → 1.0 (GOOD boundary), 85% → 1.5 (WARN boundary), lower → worse.
 */
export function recallSeverity(perfectRate: number): number {
  if (perfectRate >= RECALL_GOOD_RATE) return perfectRate >= 1 ? 0 : 1;
  return 1 + (0.5 * (RECALL_GOOD_RATE - perfectRate)) / (RECALL_GOOD_RATE - RECALL_WARN_RATE);
}

function recallCard(logs: readonly MemoLog[], window: WindowId, now: Date): SkillCard {
  const targetText = `≥ ${formatPercent(RECALL_GOOD_RATE)} perfect`;
  const windowed = applyWindow(logs, window, now);

  if (windowed.length < MIN_SAMPLES) {
    return {
      id: 'recall',
      label: 'Recall / retention',
      status: 'insufficient',
      value: null,
      unit: 'rate',
      valueText: '–',
      targetText,
      sampleSize: windowed.length,
      severity: Number.NaN,
      headline: '',
      evidence: [`${windowed.length} of ${MIN_SAMPLES} memo attempts needed in this window.`],
      recommendation: 'Not enough data — run a 10-attempt accuracy set.',
      link: link('Accuracy set', '/accuracy-sets', { count: 10 }),
      trend: [],
      worst: [],
    };
  }

  const perfectRate = windowed.filter((l) => l.perfectRecall).length / windowed.length;
  const meanAccuracy = mean(windowed.map((l) => l.recallAccuracy));
  const severity = recallSeverity(perfectRate);
  const breakdown = errorBreakdown(windowed);
  const totalErrors = breakdown.reduce((a, b) => a + b.count, 0);

  const evidence: string[] = [
    `${formatPercent(perfectRate)} perfect recall over ${windowed.length} attempts (target ${formatPercent(RECALL_GOOD_RATE)}).`,
    `Mean recall accuracy ${formatPercent(meanAccuracy, 1)}.`,
  ];
  if (breakdown.length > 0) {
    const top = breakdown[0];
    evidence.push(
      `Dominant error: ${ERROR_LABELS[top.kind]} (${top.count} of ${totalErrors}).`,
    );
  }

  const headline =
    breakdown.length > 0
      ? `Recall: ${formatPercent(perfectRate)} perfect, mostly ${ERROR_LABELS[breakdown[0].kind]}`
      : `Recall: ${formatPercent(perfectRate)} perfect over ${windowed.length} attempts`;

  return {
    id: 'recall',
    label: 'Recall / retention',
    status: statusFromSeverity(severity),
    value: perfectRate,
    unit: 'rate',
    valueText: formatPercent(perfectRate),
    targetText,
    sampleSize: windowed.length,
    severity,
    headline,
    evidence,
    recommendation:
      'Slow the memo down and run accuracy sets — a dropped target costs more than the seconds saved.',
    link: link('Accuracy set', '/accuracy-sets', { count: 10 }),
    trend: trendOf(windowed.map((l) => l.recallAccuracy)),
    worst: breakdown.map((b) => ({
      key: b.kind,
      label: ERROR_LABELS[b.kind],
      count: b.count,
      meanMs: null,
      accuracy: null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Memo overall
// ---------------------------------------------------------------------------

function memoCard(
  logs: readonly MemoLog[],
  settings: Settings,
  window: WindowId,
  now: Date,
): SkillCard {
  const targetMs = settings.memoTargetSec * 1000;
  const targetText = `≤ ${formatMs(targetMs, 0)}`;
  const windowed = applyWindow(logs, window, now).filter((l) => l.totalMemoTimeMs > 0);

  if (windowed.length < MIN_SAMPLES) {
    return {
      id: 'memo-overall',
      label: 'Full memo',
      status: 'insufficient',
      value: null,
      unit: 'ms',
      valueText: '–',
      targetText,
      sampleSize: windowed.length,
      severity: Number.NaN,
      headline: '',
      evidence: [`${windowed.length} of ${MIN_SAMPLES} memo attempts needed in this window.`],
      recommendation: 'Not enough data — run 3 full memos.',
      link: link('Full memo', '/memo', { type: 'mixed', count: 3 }),
      trend: [],
      worst: [],
    };
  }

  const times = windowed.map((l) => l.totalMemoTimeMs);
  const med = median(times);
  const severity = med / targetMs;

  const perTarget = windowed
    .map((l) => {
      const n = l.cornerTargetCount + l.edgeTargetCount;
      return n > 0 ? l.totalMemoTimeMs / n / 1000 : null;
    })
    .filter((v): v is number => v !== null);

  const cornerTimes = windowed
    .map((l) => l.cornerMemoTimeMs)
    .filter((v): v is number => v !== null && v > 0);
  const edgeTimes = windowed
    .map((l) => l.edgeMemoTimeMs)
    .filter((v): v is number => v !== null && v > 0);

  const evidence: string[] = [
    `Median ${formatMs(med)} over ${windowed.length} attempts (target ${formatMs(targetMs, 0)}).`,
  ];
  if (perTarget.length > 0) {
    evidence.push(`${median(perTarget).toFixed(2)}s per target.`);
  }
  if (cornerTimes.length > 0 && edgeTimes.length > 0) {
    evidence.push(
      `Split: corners ${formatMs(median(cornerTimes))}, edges ${formatMs(median(edgeTimes))}.`,
    );
  }

  const worst: WorstItem[] = [];
  if (cornerTimes.length > 0) {
    worst.push({ key: 'corner', label: 'Corner memo', count: cornerTimes.length, meanMs: median(cornerTimes), accuracy: null });
  }
  if (edgeTimes.length > 0) {
    worst.push({ key: 'edge', label: 'Edge memo', count: edgeTimes.length, meanMs: median(edgeTimes), accuracy: null });
  }
  worst.sort((a, b) => (b.meanMs ?? 0) - (a.meanMs ?? 0));

  const slowerHalf = worst.length === 2 ? worst[0].label.toLowerCase() : null;
  const headline = slowerHalf
    ? `Full memo: median ${formatMs(med)}, ${slowerHalf} is the slower half (${formatMs(worst[0].meanMs ?? 0)})`
    : `Full memo: median ${formatMs(med)} vs ${formatMs(targetMs, 0)} target`;

  return {
    id: 'memo-overall',
    label: 'Full memo',
    status: statusFromSeverity(severity),
    value: med,
    unit: 'ms',
    valueText: formatMs(med),
    targetText,
    sampleSize: windowed.length,
    severity,
    headline,
    evidence,
    recommendation: `Run timed memos against the ${settings.memoTargetSec}s clock; the sub-skill cards above say which half to attack first.`,
    link: link('Timed memo', '/sub30', {}),
    trend: trendOf(times),
    worst,
  };
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

/** Fixed display order of the skill cards. */
export const SKILL_ORDER: readonly SkillId[] = [
  'corner-recognition',
  'edge-recognition',
  'corner-tracing',
  'edge-tracing',
  'pair-retrieval',
  'recall',
  'memo-overall',
];

/**
 * Score every sub-skill and rank the worst first.
 *
 * ```ts
 * const report = analyzeBottlenecks({ ...logs, dictionary, settings, window: 'last50' });
 * report.top?.headline; // "Edge recognition: letters N, Q, S, W average 1.24s"
 * ```
 */
export function analyzeBottlenecks(input: BottleneckInput): BottleneckReport {
  const {
    recognitionLogs,
    pairLogs,
    traceLogs,
    memoLogs,
    dictionary,
    settings,
    window = 'last50',
    now = new Date(),
  } = input;

  const cards: SkillCard[] = [
    recognitionCard(recognitionLogs, 'corner', settings, window, now),
    recognitionCard(recognitionLogs, 'edge', settings, window, now),
    tracingCard(traceLogs, 'corner', window, now),
    tracingCard(traceLogs, 'edge', window, now),
    pairCard(pairLogs, dictionary, settings, window, now),
    recallCard(memoLogs, window, now),
    memoCard(memoLogs, settings, window, now),
  ];

  const ranked = cards
    .filter((c) => c.status !== 'insufficient')
    .sort((a, b) => b.severity - a.severity);

  const insufficient = cards.filter((c) => c.status === 'insufficient');

  const totalSamples =
    applyWindow(recognitionLogs, window, now).length +
    applyWindow(pairLogs, window, now).length +
    applyWindow(traceLogs, window, now).length +
    applyWindow(memoLogs, window, now).length;

  return {
    window,
    cards,
    ranked,
    top: ranked.find((c) => c.severity > 1) ?? ranked[0] ?? null,
    insufficient,
    totalSamples,
  };
}

/** The letters a card blames, as a `?letters=` value (`''` when it blames none). */
export function lettersParamOf(card: SkillCard): string {
  return card.worst
    .map((w) => w.label)
    .filter((l) => /^[A-X]$/.test(l))
    .join('');
}
