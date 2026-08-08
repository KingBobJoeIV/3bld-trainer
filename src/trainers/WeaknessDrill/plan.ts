/**
 * =============================================================================
 * "Train my weaknesses" — the plan builder
 * =============================================================================
 *
 * Pure. Takes every log store plus the dictionary, the weak-pair queue and the
 * settings, and returns an ordered session plan of at most
 * {@link MAX_PLAN_ITEMS} items.
 *
 * Priority is a weighted blend, with **recent failures weighted heaviest**:
 *
 *     score = 3.0 · recentFailureRate      (you got it WRONG, lately)
 *           + 1.5 · (1 − accuracy)         (you get it wrong in general)
 *           + 1.0 · latencyOvershoot       (you get it right, but slowly)
 *
 * Each term is normalised to 0..1, so the weights are the whole story.
 *
 * An item is only ever included when the data justifies it. No weak corner
 * letters means no corner item and a shorter plan — never a filler rep.
 */

import type {
  MemoLog,
  PairLog,
  RecognitionLog,
  Settings,
  TraceLog,
  PairAssociation,
  WeakPairEntry,
} from '../../storage';
import type { PieceType, SpeffzLetter } from '../../cube';
import {
  formatMs,
  formatPercent,
  mean,
  median,
  perLetterStats,
  perPairStats,
  tail,
  weakLetterReport,
  weakPairsFromLogs,
} from '../../analytics';
import type { DeepLink } from '../Bottleneck/bottleneck';
import { TRACE_TARGET_SEC_PER_TARGET, traceSamples } from '../Bottleneck/bottleneck';
import { buildHash } from '../../app/router';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** Recent failures dominate: getting it wrong beats getting it slowly. */
export const FAILURE_WEIGHT = 3;
/** Long-run accuracy. */
export const ACCURACY_WEIGHT = 1.5;
/** Latency overshoot vs the configured target. */
export const LATENCY_WEIGHT = 1;

/** Never more than this many items — a plan you finish beats a plan you read. */
export const MAX_PLAN_ITEMS = 5;

/** Latency overshoot is clamped here (2× target = full marks) before weighting. */
const LATENCY_CLAMP = 2;

/** Minimum reps before a letter can be called weak. */
const MIN_LETTER_ATTEMPTS = 3;
/** Minimum reps before a pair can be called weak. */
const MIN_PAIR_ATTEMPTS = 2;
/** Minimum traces before tracing can be blamed. */
const MIN_TRACES = 3;
/** Minimum memo attempts before memo can be blamed. */
const MIN_MEMOS = 3;
/** Longest letter list we put in a `?letters=` deep link. */
const MAX_LETTERS = 6;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** What a plan item makes you do. */
export type PlanItemKind =
  | 'corner-recognition'
  | 'edge-recognition'
  | 'pairs'
  | 'corner-tracing'
  | 'edge-tracing'
  | 'memo';

/** The three terms behind an item's score, each already normalised to 0..1. */
export interface ScoreParts {
  /** Share of recent reps that were wrong. */
  failures: number;
  /** 1 − overall accuracy. */
  accuracy: number;
  /** Latency overshoot vs target, clamped and normalised. */
  latency: number;
}

/** One thing to go and do. */
export interface PlanItem {
  /** Stable across regenerations — used as the done/pending key. */
  id: PlanItemKind;
  kind: PlanItemKind;
  /** e.g. `'20 reps — weak edge stickers'`. */
  title: string;
  /** The actual letters / pairs, e.g. `'N, Q, S, W'`. Empty when not itemised. */
  detail: string;
  /** Evidence, e.g. `'N, Q, S avg 1.30s, 78% last 20'`. */
  reason: string;
  reps: number;
  score: number;
  parts: ScoreParts;
  link: DeepLink;
}

/** A candidate that did not make the plan, and why. */
export interface SkippedItem {
  kind: PlanItemKind;
  label: string;
  why: string;
}

/** The generated session. */
export interface SessionPlan {
  generatedAt: string;
  items: PlanItem[];
  skipped: SkippedItem[];
}

/** Input to {@link buildPlan}. */
export interface PlanInput {
  recognitionLogs: readonly RecognitionLog[];
  pairLogs: readonly PairLog[];
  traceLogs: readonly TraceLog[];
  memoLogs: readonly MemoLog[];
  dictionary: Readonly<Record<string, PairAssociation>>;
  /** The active weak-pair queue. */
  weakQueue: readonly WeakPairEntry[];
  settings: Settings;
  /** Defaults to the real clock; pass it in tests. */
  now?: Date;
  /** Defaults to {@link MAX_PLAN_ITEMS}. */
  maxItems?: number;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, x));
}

/** Latency overshoot as a 0..1 term: on target = 0, `LATENCY_CLAMP`× = 1. */
export function latencyTerm(value: number, target: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(target) || target <= 0) return 0;
  return clamp01((value / target - 1) / (LATENCY_CLAMP - 1));
}

/** The weighted blend. Higher = more urgent. */
export function scoreOf(parts: ScoreParts): number {
  return (
    FAILURE_WEIGHT * clamp01(parts.failures) +
    ACCURACY_WEIGHT * clamp01(parts.accuracy) +
    LATENCY_WEIGHT * clamp01(parts.latency)
  );
}

function makeItem(
  kind: PlanItemKind,
  title: string,
  detail: string,
  reason: string,
  reps: number,
  parts: ScoreParts,
  link: DeepLink,
): PlanItem {
  return { id: kind, kind, title, detail, reason, reps, score: scoreOf(parts), parts, link };
}

function deepLink(
  label: string,
  path: string,
  params: Record<string, string | number | boolean>,
): DeepLink {
  return { label, path, params, hash: buildHash(path, params) };
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

function recognitionCandidate(
  logs: readonly RecognitionLog[],
  pieceType: PieceType,
  settings: Settings,
): PlanItem | SkippedItem {
  const kind: PlanItemKind =
    pieceType === 'corner' ? 'corner-recognition' : 'edge-recognition';
  const label = `Weak ${pieceType} stickers`;
  const criteria = settings.weakCriteria;

  const filtered = logs.filter(
    (l) => l.mode === 'sticker-recognition' && l.pieceType === pieceType,
  );
  if (filtered.length < MIN_LETTER_ATTEMPTS) {
    return { kind, label, why: `only ${filtered.length} ${pieceType} reps logged` };
  }

  const stats = perLetterStats(filtered, {
    pieceType,
    mode: 'sticker-recognition',
    recentWindow: criteria.recentWindow,
  });
  const report = weakLetterReport(stats, criteria, MIN_LETTER_ATTEMPTS);
  const weak = report.letters.slice(0, MAX_LETTERS);
  if (weak.length === 0) {
    return {
      kind,
      label,
      // Only claim "on target" when the target is what we actually judged on.
      why: report.cutoffs.adjusted
        ? `no ${pieceType} letter stands out from the rest right now`
        : `no ${pieceType} letter is off target right now`,
    };
  }

  const picked = weak.map((l) => stats.get(l)!);
  const recentCount = picked.reduce((a, s) => a + s.recentCount, 0);
  const recentMisses = picked.reduce((a, s) => a + s.recentMisses, 0);
  const avgMs = mean(picked.map((s) => s.recentMeanMs));
  const accuracy = mean(picked.map((s) => s.accuracy));
  const recentAccuracy = recentCount > 0 ? 1 - recentMisses / recentCount : 1;

  const parts: ScoreParts = {
    failures: recentCount > 0 ? recentMisses / recentCount : 0,
    accuracy: 1 - accuracy,
    latency: latencyTerm(avgMs, settings.recognitionTargetMs),
  };

  const letters = weak.join('');
  return makeItem(
    kind,
    `20 reps — weak ${pieceType} stickers`,
    weak.join(', '),
    `${weak.join(', ')} avg ${formatMs(avgMs)}, ${formatPercent(recentAccuracy)} last ${Math.min(criteria.recentWindow, recentCount)}`,
    20,
    parts,
    deepLink(`Drill ${letters}`, '/sticker-recognition', {
      type: pieceType,
      letters,
      count: 20,
    }),
  );
}

function pairCandidate(
  logs: readonly PairLog[],
  dictionary: Readonly<Record<string, PairAssociation>>,
  weakQueue: readonly WeakPairEntry[],
  settings: Settings,
): PlanItem | SkippedItem {
  const kind: PlanItemKind = 'pairs';
  const label = 'Weak letter pairs';
  const criteria = settings.weakCriteria;

  const fromLogs = weakPairsFromLogs(logs, dictionary, criteria, MIN_PAIR_ATTEMPTS);
  const queued = weakQueue.map((e) => e.pair);
  const all = [...new Set([...fromLogs, ...queued])];

  if (all.length === 0) {
    return {
      kind,
      label,
      why:
        logs.length === 0
          ? 'no pair reps logged yet'
          : 'no pair is slow, wrong or missing a word',
    };
  }

  const stats = perPairStats(logs, { recentWindow: criteria.recentWindow });
  const shown = all.slice(0, 6);
  const picked = shown.map((p) => stats.get(p)).filter((s) => s !== undefined);

  const recentCount = picked.reduce((a, s) => a + s.recentCount, 0);
  const recentMisses = picked.reduce((a, s) => a + s.recentMisses, 0);
  // Only pairs with a time can contribute one: an unencoded pair's zero would
  // pull the average down and make this item look less urgent than it is.
  const clocked = picked.filter((s) => s.recentTimedCount > 0);
  const avgMs = clocked.length > 0 ? mean(clocked.map((s) => s.recentMeanMs)) : 0;
  const accuracy = picked.length > 0 ? mean(picked.map((s) => s.accuracy)) : 1;
  const missing = all.filter((p) => {
    const entry = dictionary[p];
    return !entry || entry.word.trim().length === 0;
  });

  const parts: ScoreParts = {
    failures: recentCount > 0 ? recentMisses / recentCount : missing.length > 0 ? 1 : 0,
    accuracy: 1 - accuracy,
    latency: latencyTerm(avgMs, settings.pairTargetMs),
  };

  const reasonBits: string[] = [shown.join(', ')];
  if (picked.length > 0) {
    if (clocked.length > 0) reasonBits.push(`avg ${formatMs(avgMs)}`);
    reasonBits.push(`${formatPercent(accuracy)} accurate`);
  }
  if (missing.length > 0) reasonBits.push(`${missing.length} with no word`);
  if (queued.length > 0) reasonBits.push(`${queued.length} in the weak queue`);

  return makeItem(
    kind,
    '15 reps — weak letter pairs',
    shown.join(', '),
    reasonBits.join(', '),
    15,
    parts,
    deepLink('Drill weak pairs', '/letter-pairs', {
      weak: 1,
      count: 15,
      mode: 'pair-to-word',
    }),
  );
}

function tracingCandidate(
  logs: readonly TraceLog[],
  pieceType: PieceType,
): PlanItem | SkippedItem {
  const kind: PlanItemKind = pieceType === 'corner' ? 'corner-tracing' : 'edge-tracing';
  const label = `${pieceType === 'corner' ? 'Corner' : 'Edge'} tracing`;

  const relevant = logs.filter((l) => l.pieceType === pieceType || l.pieceType === 'full');
  const samples = traceSamples(relevant)[pieceType];
  if (samples.length < MIN_TRACES) {
    return { kind, label, why: `only ${samples.length} ${pieceType} traces logged` };
  }

  const med = median(samples.map((s) => s.secPerTarget));
  const accuracy = mean(relevant.map((l) => l.accuracy));
  const failures = relevant.filter((l) => !l.correct).length / relevant.length;

  if (med <= TRACE_TARGET_SEC_PER_TARGET && accuracy >= 1) {
    return {
      kind,
      label,
      why: `${med.toFixed(2)}s per target with clean traces — already on target`,
    };
  }

  const parts: ScoreParts = {
    failures,
    accuracy: 1 - accuracy,
    latency: latencyTerm(med, TRACE_TARGET_SEC_PER_TARGET),
  };

  return makeItem(
    kind,
    `5 traces — ${pieceType}s only`,
    `${samples.length} recent traces`,
    `${med.toFixed(2)}s/target, ${formatPercent(accuracy)} accurate over ${samples.length} traces`,
    5,
    parts,
    deepLink(`Trace ${pieceType}s`, '/tracing', { type: pieceType, count: 5 }),
  );
}

function memoCandidate(
  logs: readonly MemoLog[],
  settings: Settings,
): PlanItem | SkippedItem {
  const kind: PlanItemKind = 'memo';
  const label = 'Full memo';
  const recent = tail(logs, settings.weakCriteria.recentWindow);

  if (recent.length < MIN_MEMOS) {
    return { kind, label, why: `only ${recent.length} memo attempts logged` };
  }

  const targetMs = settings.memoTargetSec * 1000;
  const med = median(recent.map((l) => l.totalMemoTimeMs));
  const perfectRate = recent.filter((l) => l.perfectRecall).length / recent.length;
  const accuracy = mean(recent.map((l) => l.recallAccuracy));

  if (perfectRate >= 0.95 && med <= targetMs) {
    return {
      kind,
      label,
      why: `${formatPercent(perfectRate)} perfect at ${formatMs(med)} — already on target`,
    };
  }

  const parts: ScoreParts = {
    failures: 1 - perfectRate,
    accuracy: 1 - accuracy,
    latency: latencyTerm(med, targetMs),
  };

  return makeItem(
    kind,
    '3 attempts — full memo',
    `median ${formatMs(med)}`,
    `${formatPercent(perfectRate)} perfect recall, median ${formatMs(med)} vs ${settings.memoTargetSec}s target`,
    3,
    parts,
    deepLink('Full memo', '/memo', { type: 'mixed', count: 3 }),
  );
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

function isItem(x: PlanItem | SkippedItem): x is PlanItem {
  return 'score' in x;
}

/**
 * Build the session plan.
 *
 * ```ts
 * const plan = buildPlan({ recognitionLogs, pairLogs, traceLogs, memoLogs,
 *                          dictionary, weakQueue, settings });
 * plan.items[0].reason; // "N, Q, S avg 1.30s, 78% last 20"
 * ```
 */
export function buildPlan(input: PlanInput): SessionPlan {
  const {
    recognitionLogs,
    pairLogs,
    traceLogs,
    memoLogs,
    dictionary,
    weakQueue,
    settings,
    now = new Date(),
    maxItems = MAX_PLAN_ITEMS,
  } = input;

  const candidates: (PlanItem | SkippedItem)[] = [
    recognitionCandidate(recognitionLogs, 'corner', settings),
    recognitionCandidate(recognitionLogs, 'edge', settings),
    pairCandidate(pairLogs, dictionary, weakQueue, settings),
    tracingCandidate(traceLogs, 'corner'),
    tracingCandidate(traceLogs, 'edge'),
    memoCandidate(memoLogs, settings),
  ];

  const items = candidates
    .filter(isItem)
    .sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind))
    .slice(0, Math.max(0, maxItems));

  const kept = new Set(items.map((i) => i.kind));
  const skipped: SkippedItem[] = candidates
    .filter((c): c is SkippedItem => !isItem(c))
    .concat(
      candidates
        .filter(isItem)
        .filter((i) => !kept.has(i.kind))
        .map((i) => ({
          kind: i.kind,
          label: i.title,
          why: 'below the top 5 by priority score',
        })),
    );

  return { generatedAt: now.toISOString(), items, skipped };
}

/** Total reps a plan asks for, for the "this will take N reps" line. */
export function planRepCount(plan: SessionPlan): number {
  return plan.items.reduce((a, i) => a + i.reps, 0);
}

/** Convenience for the UI: are any letters actually named in this plan? */
export function planLetters(plan: SessionPlan): SpeffzLetter[] {
  const out = new Set<SpeffzLetter>();
  for (const item of plan.items) {
    const letters = item.link.params.letters;
    if (typeof letters === 'string') {
      for (const ch of letters) out.add(ch as SpeffzLetter);
    }
  }
  return [...out];
}
