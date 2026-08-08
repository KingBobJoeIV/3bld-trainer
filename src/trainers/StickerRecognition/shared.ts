/**
 * =============================================================================
 * Recognition drills — shared pure logic
 * =============================================================================
 *
 * Everything both recognition trainers need that is NOT React:
 *
 * - the session config (piece type, letter pool, weak filtering, length), how a
 *   route query string maps onto it, and how it is flattened into the
 *   `RecognitionSession` record the reps are filed against,
 * - card scheduling: which (letter, pieceType) cards a config produces, how
 *   weak cards are filtered or up-weighted, and how the next card is drawn
 *   without ever repeating the previous one,
 * - per-session aggregation and latency bucketing for the summary screen.
 *
 * `src/trainers/ReverseRecognition` imports from here — this file (and its
 * sibling `.tsx` files) is the shared layer for BOTH recognition modules, kept
 * inside `StickerRecognition/` rather than in `src/components`.
 *
 * Everything here is pure and synchronous: no storage, no DOM, no React. That
 * is what makes it unit-testable (`shared.test.ts`).
 */

import type { PieceType, RNG, SpeffzLetter } from '../../cube';
import { ALL_LETTERS } from '../../cube';
import type { DrillPieceType } from '../../app/router';
import { paramCount, paramLetters, paramPieceType, paramWeak, parseLetterPool } from '../../app/router';
import type {
  AnswerMode,
  CubeMode,
  NewLog,
  PoolPreset,
  RecognitionLog,
  RecognitionMode,
  RecognitionSession,
  WeakCriteria,
  WeakThresholds,
} from '../../storage';
import type { WeakCutoffs } from '../../analytics';
import {
  formatMs,
  mean,
  median,
  percentile,
  weakCutoffs,
  weakLettersFromLogs,
  weakWeights,
  weightedPick,
} from '../../analytics';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/**
 * The three config vocabularies live in `src/storage/types` now that they are
 * persisted on a {@link RecognitionSession}, and are re-exported here so every
 * drill keeps importing them from the module that owns the config.
 *
 * - `PoolPreset` — which slice of the alphabet a session draws from.
 * - `CubeMode`   — solved cube, or a fresh scramble behind every card.
 * - `AnswerMode` — the position's letter, or where its sticker belongs.
 *   Meaningless while the cube is solved; see {@link effectiveAnswerMode}.
 */
export type { AnswerMode, CubeMode, PoolPreset };

/** A recognition session's setup. Shared by both recognition trainers. */
export interface DrillConfig {
  /** `'mixed'` draws corner AND edge cards from the same pool. */
  pieceType: DrillPieceType;
  preset: PoolPreset;
  /** Raw text for `preset === 'custom'` — parsed with `parseLetterPool`. */
  custom: string;
  /** Drill only letters currently flagged weak (with backfill, see below). */
  weakOnly: boolean;
  /** Sample weak letters ~3x as often as the rest. */
  weighted: boolean;
  /** Cards in the session; `null` is endless. */
  count: number | null;
  /** Solved cube (default) or a fresh scramble behind every card. */
  cube: CubeMode;
  /** What a scrambled card asks for. Ignored while `cube === 'solved'`. */
  answer: AnswerMode;
}

/** Session length offered on the config screen (besides endless). */
export const COUNT_CHOICES: readonly number[] = [25, 50, 100, 200];

/** Used when `?count` is present but unparseable. */
export const DEFAULT_COUNT = 50;

/** How many weak cards a weak-only session needs before it stops backfilling. */
export const MIN_WEAK_POOL = 3;

/** How much more often a weak card is drawn in weighted mode. */
export const WEAK_WEIGHT = 3;

/** The starting point when nothing is specified. */
export const DEFAULT_CONFIG: DrillConfig = {
  pieceType: 'corner',
  preset: 'all',
  custom: '',
  weakOnly: false,
  weighted: true,
  count: null,
  cube: 'solved',
  answer: 'position',
};

/**
 * The answer mode that actually applies: a solved cube is always answered with
 * the position letter, whatever `config.answer` happens to hold.
 */
export function effectiveAnswerMode(config: DrillConfig): AnswerMode {
  return config.cube === 'scrambled' ? config.answer : 'position';
}

const A_TO_L = ALL_LETTERS.slice(0, 12);
const M_TO_X = ALL_LETTERS.slice(12);

function sameLetters(a: readonly SpeffzLetter[], b: readonly SpeffzLetter[]): boolean {
  return a.length === b.length && a.every((l, i) => l === b[i]);
}

/** The letters a config draws from, in Speffz order. Never empty. */
export function configLetters(config: DrillConfig): SpeffzLetter[] {
  switch (config.preset) {
    case 'a-l':
      return [...A_TO_L];
    case 'm-x':
      return [...M_TO_X];
    case 'custom':
      return parseLetterPool(config.custom) ?? [...ALL_LETTERS];
    case 'all':
    default:
      return [...ALL_LETTERS];
  }
}

/** True when the custom text is non-empty but contains no usable letter. */
export function customIsEmpty(config: DrillConfig): boolean {
  return config.preset === 'custom' && parseLetterPool(config.custom) === null;
}

/**
 * `?cube=solved|scrambled`. Anything else (including absent) yields `fallback`.
 * Kept here rather than in the router: only this module understands it.
 */
export function paramCubeMode(
  params: URLSearchParams,
  fallback: CubeMode = DEFAULT_CONFIG.cube,
): CubeMode {
  const raw = (params.get('cube') ?? '').toLowerCase();
  if (raw === 'scrambled' || raw === 'scramble' || raw === 'random') return 'scrambled';
  if (raw === 'solved' || raw === 'clean') return 'solved';
  return fallback;
}

/** `?answer=position|target`. Anything else (including absent) yields `fallback`. */
export function paramAnswerMode(
  params: URLSearchParams,
  fallback: AnswerMode = DEFAULT_CONFIG.answer,
): AnswerMode {
  const raw = (params.get('answer') ?? '').toLowerCase();
  if (raw === 'target' || raw === 'belongs' || raw === 'destination') return 'target';
  if (raw === 'position' || raw === 'pos' || raw === 'sticker') return 'position';
  return fallback;
}

/**
 * Build a config from a route query string
 * (`?type=&letters=&weak=&count=&cube=&answer=`). Absent parameters fall back
 * to {@link DEFAULT_CONFIG}; `?letters=A-L` and `?letters=M-X` snap onto the
 * matching preset so the config screen shows the link the way the user would
 * have set it up by hand.
 */
export function configFromParams(params: URLSearchParams): DrillConfig {
  const letters = paramLetters(params);
  let preset: PoolPreset = DEFAULT_CONFIG.preset;
  let custom = DEFAULT_CONFIG.custom;
  if (letters) {
    if (sameLetters(letters, ALL_LETTERS)) preset = 'all';
    else if (sameLetters(letters, A_TO_L)) preset = 'a-l';
    else if (sameLetters(letters, M_TO_X)) preset = 'm-x';
    else {
      preset = 'custom';
      custom = letters.join('');
    }
  }
  return {
    pieceType: paramPieceType(params, DEFAULT_CONFIG.pieceType),
    preset,
    custom,
    weakOnly: paramWeak(params),
    weighted: DEFAULT_CONFIG.weighted,
    count: params.has('count') ? paramCount(params, DEFAULT_COUNT) : null,
    cube: paramCubeMode(params),
    answer: paramAnswerMode(params),
  };
}

/** True when a route carries any drill parameter (i.e. it is a deep link). */
export function hasDrillParams(params: URLSearchParams): boolean {
  return (
    params.has('type') ||
    params.has('letters') ||
    params.has('weak') ||
    params.has('count') ||
    params.has('cube') ||
    params.has('answer')
  );
}

/**
 * The query string a config would produce — used for stats deep links.
 *
 * `cube` is emitted only when it is not the default, and `answer` only when it
 * actually applies, so a solved-cube session still produces exactly the link it
 * always did.
 */
export function configToParams(config: DrillConfig): Record<string, string> {
  const out: Record<string, string> = { type: config.pieceType };
  if (config.preset === 'a-l') out.letters = 'A-L';
  else if (config.preset === 'm-x') out.letters = 'M-X';
  else if (config.preset === 'custom') out.letters = configLetters(config).join('');
  if (config.weakOnly) out.weak = '1';
  if (config.count !== null) out.count = String(config.count);
  if (config.cube === 'scrambled') {
    out.cube = 'scrambled';
    out.answer = effectiveAnswerMode(config);
  }
  return out;
}

/**
 * The drill-specific numbers worth keeping alongside a session's config,
 * because they change what its latencies mean: a 1.5s deadline and a 3s one
 * produce different timeout rates from identical recognition.
 *
 * All optional — plain sticker and reverse recognition have none of them.
 */
export interface SessionParams {
  deadlineMs?: number | null;
  snapMs?: number;
  instantMs?: number;
  revealMs?: number;
  gate?: string;
  input?: RecognitionSession['input'];
}

/**
 * Flatten a config into the record that will be stored for the session.
 *
 * `letters` is written out in full rather than as a preset alone, so a custom
 * pool is readable years later and `preset: 'all'` still says which alphabet
 * "all" meant. `answer` is the *effective* mode, so a solved-cube session never
 * claims to have been asking for targets.
 *
 * Pure: it does not write anything. See `useDrillSession`.
 */
export function sessionRecordFrom(
  mode: RecognitionMode,
  config: DrillConfig,
  params: SessionParams = {},
): NewLog<RecognitionSession> {
  return {
    mode,
    scope: config.pieceType,
    letters: configLetters(config).join(''),
    preset: config.preset,
    weakOnly: config.weakOnly,
    weighted: config.weighted,
    count: config.count,
    cube: config.cube,
    answer: effectiveAnswerMode(config),
    // Spread only what this drill actually has, so a sticker session's record
    // does not carry a row of empty snap fields.
    ...(params.deadlineMs !== undefined ? { deadlineMs: params.deadlineMs } : {}),
    ...(params.snapMs !== undefined ? { snapMs: params.snapMs } : {}),
    ...(params.instantMs !== undefined ? { instantMs: params.instantMs } : {}),
    ...(params.revealMs !== undefined ? { revealMs: params.revealMs } : {}),
    ...(params.gate !== undefined ? { gate: params.gate } : {}),
    ...(params.input !== undefined ? { input: params.input } : {}),
  };
}

/**
 * Short label for the cube + answer mode, e.g. `"scrambled · where it belongs"`.
 * `null` for a plain solved cube — the original sessions read exactly as before.
 */
export function cubeModeLabel(config: DrillConfig): string | null {
  if (config.cube !== 'scrambled') return null;
  return effectiveAnswerMode(config) === 'target'
    ? 'scrambled · where it belongs'
    : 'scrambled · position letter';
}

/** One line describing a session, for the drill subtitle. */
export function configSubtitle(config: DrillConfig, poolSize: number): string {
  const parts: string[] = [];
  parts.push(config.pieceType === 'mixed' ? 'corners + edges' : `${config.pieceType}s`);
  const cube = cubeModeLabel(config);
  if (cube) parts.push(cube);
  parts.push(
    config.preset === 'all'
      ? 'A–X'
      : config.preset === 'custom'
        ? configLetters(config).join('')
        : config.preset.toUpperCase(),
  );
  if (config.weakOnly) parts.push('weak only');
  else if (config.weighted) parts.push(`weak ×${WEAK_WEIGHT}`);
  parts.push(config.count === null ? 'endless' : `${config.count} cards`);
  parts.push(`${poolSize} cards in pool`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/** One drilled sticker: a letter is only unambiguous alongside its piece type. */
export interface CardItem {
  letter: SpeffzLetter;
  pieceType: PieceType;
}

/** Stable identity of a card (`"A:corner"`). */
export function cardKey(card: CardItem): string {
  return `${card.letter}:${card.pieceType}`;
}

/** True when two cards are the same sticker. */
export function sameCard(a: CardItem | null, b: CardItem | null): boolean {
  return a !== null && b !== null && a.letter === b.letter && a.pieceType === b.pieceType;
}

/**
 * Every card a config can show: one per letter for a single piece type, two per
 * letter (corner + edge) for `'mixed'`.
 */
export function buildCardPool(
  pieceType: DrillPieceType,
  letters: readonly SpeffzLetter[],
): CardItem[] {
  const types: PieceType[] = pieceType === 'mixed' ? ['corner', 'edge'] : [pieceType];
  const out: CardItem[] = [];
  for (const letter of letters) {
    for (const type of types) out.push({ letter, pieceType: type });
  }
  return out;
}

/** Weak letters, split by piece type — corner K and edge K are different skills. */
export interface WeakSets {
  corner: ReadonlySet<SpeffzLetter>;
  edge: ReadonlySet<SpeffzLetter>;
}

/** No weak letters at all. */
export const NO_WEAK: WeakSets = { corner: new Set(), edge: new Set() };

/** Is this exact sticker currently weak? */
export function isWeakCard(card: CardItem, weak: WeakSets): boolean {
  return weak[card.pieceType].has(card.letter);
}

/** Weak letters for one mode, split by piece type, straight from the logs. */
export function computeWeakSets(
  logs: readonly RecognitionLog[],
  criteria: WeakCriteria,
  mode: RecognitionMode,
): WeakSets {
  return {
    corner: new Set(weakLettersFromLogs(logs, criteria, { mode, pieceType: 'corner' })),
    edge: new Set(weakLettersFromLogs(logs, criteria, { mode, pieceType: 'edge' })),
  };
}

/** Result of narrowing a pool down to its weak cards. */
export interface WeakOnlyResult {
  pool: CardItem[];
  /** True when there were too few weak cards, so the full pool is used. */
  backfilled: boolean;
  /** How many weak cards the pool contained. */
  weakCount: number;
}

/**
 * Keep only the weak cards — unless there are fewer than `minimum` of them, in
 * which case the whole pool comes back with `backfilled` set, so the UI can say
 * "not enough weak letters yet, drilling everything".
 */
export function applyWeakOnly(
  pool: readonly CardItem[],
  weak: WeakSets,
  minimum = MIN_WEAK_POOL,
): WeakOnlyResult {
  const weakCards = pool.filter((card) => isWeakCard(card, weak));
  if (weakCards.length < minimum) {
    return { pool: [...pool], backfilled: true, weakCount: weakCards.length };
  }
  return { pool: weakCards, backfilled: false, weakCount: weakCards.length };
}

/** Sampling weights: `WEAK_WEIGHT` for weak cards, 1 for the rest. */
export function cardWeights(
  pool: readonly CardItem[],
  weak: WeakSets,
  weight = WEAK_WEIGHT,
): number[] {
  const weakKeys = new Set(
    pool.filter((card) => isWeakCard(card, weak)).map(cardKey),
  );
  return weakWeights(pool.map(cardKey), weakKeys, weight);
}

/**
 * Draw the next card.
 *
 * The previous card is excluded (whenever the pool has an alternative), so the
 * same sticker never appears twice in a row — back-to-back repeats are answered
 * from short-term memory, not recognition, and would pollute the latencies.
 *
 * `weights` is index-aligned with `pool`; pass `null` for a uniform draw.
 */
export function pickNextCard(
  pool: readonly CardItem[],
  previous: CardItem | null,
  weights: readonly number[] | null,
  rng: RNG = Math.random,
): CardItem {
  if (pool.length === 0) throw new Error('pickNextCard: empty pool');
  if (pool.length === 1) return { ...pool[0] };

  const indices: number[] = [];
  for (let i = 0; i < pool.length; i++) {
    if (!sameCard(pool[i], previous)) indices.push(i);
  }
  // Only possible if the pool is entirely made of the previous card.
  const usable = indices.length > 0 ? indices : pool.map((_, i) => i);

  const items = usable.map((i) => pool[i]);
  const w =
    weights && weights.length === pool.length ? usable.map((i) => weights[i]) : items.map(() => 1);
  return { ...weightedPick(items, w, rng) };
}

// ---------------------------------------------------------------------------
// Session records
// ---------------------------------------------------------------------------

/** One answered card, kept in memory for the session summary. */
export interface SessionRep {
  letter: SpeffzLetter;
  pieceType: PieceType;
  latencyMs: number;
  correct: boolean;
  /** What the user answered, when it can be expressed as a letter. */
  answerLetter?: string;
  /** For reverse recognition: the piece type of the sticker actually clicked. */
  answerPieceType?: PieceType;
}

/** Headline numbers for one session. */
export interface SessionSummaryData {
  count: number;
  correct: number;
  misses: number;
  accuracy: number;
  meanMs: number;
  medianMs: number;
  /** 90th-percentile latency — the bad-case rep, not the lucky one. */
  p90Ms: number;
  bestMs: number;
  /** How many reps came in at or under the target. */
  underTarget: number;
  /** `underTarget / count`, 0 when there are no reps. */
  underTargetRate: number;
}

/** True when a rep hit the per-sticker goal. */
export function isUnderTarget(latencyMs: number, targetMs: number): boolean {
  return latencyMs <= targetMs;
}

/** Aggregate a session. Safe on an empty list. */
export function summarizeSession(
  reps: readonly SessionRep[],
  targetMs: number,
): SessionSummaryData {
  const latencies = reps.map((r) => r.latencyMs);
  const correct = reps.filter((r) => r.correct).length;
  const under = reps.filter((r) => isUnderTarget(r.latencyMs, targetMs)).length;
  return {
    count: reps.length,
    correct,
    misses: reps.length - correct,
    accuracy: reps.length === 0 ? 1 : correct / reps.length,
    meanMs: mean(latencies),
    medianMs: median(latencies),
    p90Ms: percentile(latencies, 0.9),
    bestMs: latencies.length === 0 ? 0 : Math.min(...latencies),
    underTarget: under,
    underTargetRate: reps.length === 0 ? 0 : under / reps.length,
  };
}

/** Per-sticker aggregation of one session. */
export interface SessionCardStat {
  key: string;
  letter: SpeffzLetter;
  pieceType: PieceType;
  count: number;
  misses: number;
  accuracy: number;
  meanMs: number;
  medianMs: number;
  /** 90th-percentile latency across this card's reps this session. */
  p90Ms: number;
  worstMs: number;
}

/**
 * One row per (letter, pieceType) seen this session, slowest first — the
 * "A: 0.31s, 100%" table.
 */
export function sessionCardStats(reps: readonly SessionRep[]): SessionCardStat[] {
  const grouped = new Map<string, SessionRep[]>();
  for (const rep of reps) {
    const key = cardKey(rep);
    const list = grouped.get(key);
    if (list) list.push(rep);
    else grouped.set(key, [rep]);
  }

  const rows: SessionCardStat[] = [];
  for (const [key, group] of grouped) {
    const latencies = group.map((r) => r.latencyMs);
    const misses = group.filter((r) => !r.correct).length;
    rows.push({
      key,
      letter: group[0].letter,
      pieceType: group[0].pieceType,
      count: group.length,
      misses,
      accuracy: (group.length - misses) / group.length,
      meanMs: mean(latencies),
      medianMs: median(latencies),
      p90Ms: percentile(latencies, 0.9),
      worstMs: Math.max(...latencies),
    });
  }
  rows.sort((a, b) => b.meanMs - a.meanMs || a.letter.localeCompare(b.letter));
  return rows;
}

/**
 * The cutoffs to judge one session's rows against — the session is its own
 * population, so a slow session flags its own worst cards rather than all of
 * them. Absolute criteria in, absolute cutoffs out.
 */
export function sessionWeakCutoffs(
  rows: readonly SessionCardStat[],
  criteria: WeakCriteria,
): WeakCutoffs {
  return weakCutoffs(
    rows.map((row) => ({ recentMeanMs: row.meanMs, recentAccuracy: row.accuracy })),
    criteria,
  );
}

/**
 * Session-scoped weakness: too slow on average, or missed at all beyond the
 * accuracy floor. Deliberately simpler than the all-time `weakLetters`, which
 * judges on the trailing window across every session.
 *
 * Pass {@link sessionWeakCutoffs} to judge relative to the session; passing
 * the raw criteria judges against the fixed targets.
 */
export function isWeakSessionRow(row: SessionCardStat, cutoffs: WeakThresholds): boolean {
  return row.accuracy < cutoffs.minAccuracy || row.meanMs > cutoffs.maxAvgLatencyMs;
}

/** Every rep that was answered wrong, newest first. */
export function missedReps(reps: readonly SessionRep[]): SessionRep[] {
  return reps.filter((r) => !r.correct).reverse();
}

// ---------------------------------------------------------------------------
// Latency buckets
// ---------------------------------------------------------------------------

/** One bar of the latency distribution. Bounds are inclusive of `max`. */
export interface LatencyBucket {
  key: string;
  label: string;
  min: number;
  /** `null` on the open-ended top bucket. */
  max: number | null;
}

/**
 * Buckets relative to the user's target, so the chart keeps meaning as the
 * target moves from 1.0s down to 0.5s.
 */
export function latencyBuckets(targetMs: number): LatencyBucket[] {
  const t = Math.max(1, targetMs);
  return [
    { key: 'under', label: `≤ ${formatMs(t, 2)}`, min: 0, max: t },
    { key: '1.5x', label: `≤ ${formatMs(t * 1.5, 2)}`, min: t, max: t * 1.5 },
    { key: '2x', label: `≤ ${formatMs(t * 2, 2)}`, min: t * 1.5, max: t * 2 },
    { key: '3x', label: `≤ ${formatMs(t * 3, 2)}`, min: t * 2, max: t * 3 },
    { key: 'over', label: `> ${formatMs(t * 3, 2)}`, min: t * 3, max: null },
  ];
}

/** Which bucket a latency lands in (index into {@link latencyBuckets}). */
export function latencyBucketIndex(latencyMs: number, targetMs: number): number {
  const buckets = latencyBuckets(targetMs);
  for (let i = 0; i < buckets.length; i++) {
    const max = buckets[i].max;
    if (max === null || latencyMs <= max) return i;
  }
  return buckets.length - 1;
}

/** Counts per bucket, index-aligned with {@link latencyBuckets}. */
export function bucketCounts(latencies: readonly number[], targetMs: number): number[] {
  const counts = latencyBuckets(targetMs).map(() => 0);
  for (const ms of latencies) counts[latencyBucketIndex(ms, targetMs)] += 1;
  return counts;
}

// ---------------------------------------------------------------------------
// Small shared labels
// ---------------------------------------------------------------------------

/** `'corner'` -> `'corner'`, kept as a function so wording lives in one place. */
export function pieceTypeLabel(pieceType: PieceType): string {
  return pieceType === 'corner' ? 'corner' : 'edge';
}

/** Human label for a card: `"K · edge"`. */
export function cardLabel(card: CardItem): string {
  return `${card.letter} · ${pieceTypeLabel(card.pieceType)}`;
}
