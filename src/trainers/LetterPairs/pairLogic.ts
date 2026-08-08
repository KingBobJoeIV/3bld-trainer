/**
 * =============================================================================
 * Letter-pair drill logic
 * =============================================================================
 *
 * Everything in this file is pure: no React, no storage writes, no `Date.now()`
 * unless it is handed in. The components under `LetterPairs/` and
 * `PairEncoding/` own the side effects; this file owns the decisions.
 *
 * Vocabulary used throughout:
 *
 * - **pair**        two uppercase Speffz letters, `"KR"`. `KR !== RK`.
 * - **association** the user's memo word for a pair (`KR -> "car"`). Phonetic,
 *                   not spelling — the dictionary never validates the word.
 * - **saved pair**  a pair with a non-blank word in the dictionary.
 * - **weak pair**   in the manual weak queue, OR flagged by `weakPairsFromLogs`
 *                   (slow / inaccurate / drilled-but-unsaved).
 *
 * The dictionary grows organically: pairs are never pre-created, so every pool
 * builder here has to cope with a dictionary of size 0.
 */

import type { RNG, SpeffzLetter } from '../../cube';
import { ALL_LETTERS } from '../../cube';
import { weakPairsFromLogs } from '../../analytics';
import type { PairStats } from '../../analytics';
import { weightedPick } from '../../analytics';
import type { PairAssociation, PairLog, WeakCriteria } from '../../storage';

/** How much more likely a weak pair is to be drawn than a healthy one. */
export const WEAK_WEIGHT = 3;

/** Correct answers in a row (within one session) that clear a weak-queue pair. */
export const RESOLVE_STREAK = 3;

/** Default length of a Mode D encoding sequence. */
export const DEFAULT_SEQUENCE_LENGTH = 6;

// ---------------------------------------------------------------------------
// Pair primitives
// ---------------------------------------------------------------------------

/**
 * Every pair that can occur in a real memo: 24 x 23 = 552 ordered pairs of
 * *distinct* letters. Same-letter pairs ("AA") are excluded because a piece is
 * never shot to itself — but they remain legal dictionary keys, so
 * {@link isValidPair} still accepts them.
 */
export const ALL_PAIRS: readonly string[] = ALL_LETTERS.flatMap((a) =>
  ALL_LETTERS.filter((b) => b !== a).map((b) => `${a}${b}`),
);

/** True for exactly two Speffz letters, e.g. `"KR"` or `"AA"`. */
export function isValidPair(pair: string): boolean {
  return /^[A-X]{2}$/.test(pair);
}

/** True for a pair that could actually appear in a memo (two *distinct* letters). */
export function isMemoPair(pair: string): boolean {
  return isValidPair(pair) && pair[0] !== pair[1];
}

/**
 * What a pair `<input>` should hold after a keystroke: uppercase, non-Speffz
 * characters dropped, never longer than two letters.
 *
 * `sanitizePairInput(' kr9x ') === 'KR'`
 */
export function sanitizePairInput(raw: string): string {
  return (raw ?? '').toUpperCase().replace(/[^A-X]/g, '').slice(0, 2);
}

/** The two letters of a pair, or `null` when it is not a well-formed pair. */
export function pairLetters(pair: string): [SpeffzLetter, SpeffzLetter] | null {
  if (!isValidPair(pair)) return null;
  return [pair[0] as SpeffzLetter, pair[1] as SpeffzLetter];
}

/** `['KR','BT']` -> `'KR BT'`. */
export function formatPairSequence(pairs: readonly string[]): string {
  return pairs.join(' ');
}

/** True when the dictionary holds a non-blank word for this pair. */
export function hasWord(
  dictionary: Readonly<Record<string, PairAssociation>>,
  pair: string,
): boolean {
  const entry = dictionary[pair];
  return Boolean(entry && entry.word.trim().length > 0);
}

/** The word for a pair, or `''` when there is none. */
export function wordFor(
  dictionary: Readonly<Record<string, PairAssociation>>,
  pair: string,
): string {
  return dictionary[pair]?.word?.trim() ?? '';
}

/** Every pair with a non-blank word, alphabetically. */
export function savedPairs(
  dictionary: Readonly<Record<string, PairAssociation>>,
): string[] {
  return Object.keys(dictionary)
    .filter((pair) => hasWord(dictionary, pair))
    .sort();
}

// ---------------------------------------------------------------------------
// Random generation
// ---------------------------------------------------------------------------

/** A uniformly random memo pair (two distinct letters). */
export function randomPair(rng: RNG = Math.random): string {
  const a = ALL_LETTERS[Math.floor(rng() * ALL_LETTERS.length) % ALL_LETTERS.length];
  let b = a;
  while (b === a) {
    b = ALL_LETTERS[Math.floor(rng() * ALL_LETTERS.length) % ALL_LETTERS.length];
  }
  return `${a}${b}`;
}

/** Options for {@link generatePairSequence}. */
export interface SequenceOptions {
  /** Draw from this pool instead of all 552 memo pairs. Empty pool = ignored. */
  pool?: readonly string[];
  /** Allow the same pair twice in a row. Default false. */
  allowAdjacentRepeats?: boolean;
  rng?: RNG;
}

/**
 * A memo-shaped sequence of `count` pairs.
 *
 * Guarantees:
 * - exactly `count` entries (0 for a non-positive count),
 * - every entry has two *distinct* letters,
 * - no pair repeats back-to-back unless `allowAdjacentRepeats` is set or the
 *   pool has only one member.
 *
 * The same pair may appear more than once overall — real memos do that.
 */
export function generatePairSequence(
  count: number,
  options: SequenceOptions = {},
): string[] {
  const { allowAdjacentRepeats = false, rng = Math.random } = options;
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return [];

  const pool = (options.pool ?? []).filter(isMemoPair);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    let next = pool.length > 0
      ? pool[Math.floor(rng() * pool.length) % pool.length]
      : randomPair(rng);
    if (!allowAdjacentRepeats && out.length > 0 && next === out[out.length - 1]) {
      const canAvoid = pool.length === 0 || pool.length > 1;
      // Bounded retry: never spin forever on a degenerate pool.
      for (let attempt = 0; canAvoid && attempt < 12 && next === out[out.length - 1]; attempt++) {
        next = pool.length > 0
          ? pool[Math.floor(rng() * pool.length) % pool.length]
          : randomPair(rng);
      }
    }
    out.push(next);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pool building
// ---------------------------------------------------------------------------

/** Inputs for {@link buildPairPool}. */
export interface PairPoolOptions {
  dictionary: Readonly<Record<string, PairAssociation>>;
  /** Active manual weak-queue keys (`getWeakPairKeys()`). */
  weakQueue?: readonly string[];
  /** Pair logs, chronological, for latency/accuracy-based weakness. */
  logs?: readonly PairLog[];
  criteria: WeakCriteria;
  /** `?weak=1`: restrict the pool to weak pairs instead of merely biasing. */
  weakOnly?: boolean;
  /** Include pairs with no association yet (Rapid mode's "all pairs" toggle). */
  includeUnsaved?: boolean;
  /** Weight multiplier for weak pairs. Default {@link WEAK_WEIGHT}. */
  weakWeight?: number;
}

/** A drawable pool: parallel `pairs`/`weights` arrays plus the weak set. */
export interface PairPool {
  pairs: string[];
  weights: number[];
  /** Everything considered weak right now (queue ∪ log-derived). */
  weak: Set<string>;
  /** True when `weakOnly` was asked for but no weak pair was drawable. */
  weakFallback: boolean;
}

/** The union of the manual queue and the log-derived weak pairs. */
export function weakPairSet(options: {
  dictionary: Readonly<Record<string, PairAssociation>>;
  weakQueue?: readonly string[];
  logs?: readonly PairLog[];
  criteria: WeakCriteria;
}): Set<string> {
  const set = new Set<string>(options.weakQueue ?? []);
  for (const pair of weakPairsFromLogs(options.logs ?? [], options.dictionary, options.criteria)) {
    set.add(pair);
  }
  return set;
}

/**
 * Build the pool a drill draws from.
 *
 * Base pool: saved pairs only, unless `includeUnsaved` widens it to all 552
 * memo pairs (Rapid mode, where meeting an unsaved pair is the *point* — it
 * triggers the inline add form and grows the dictionary).
 *
 * `weakOnly` narrows the base to its weak members. If that would leave nothing
 * drawable the base is kept and `weakFallback` is set, so the UI can say why.
 */
export function buildPairPool(options: PairPoolOptions): PairPool {
  const {
    dictionary,
    weakQueue = [],
    logs = [],
    criteria,
    weakOnly = false,
    includeUnsaved = false,
    weakWeight = WEAK_WEIGHT,
  } = options;

  const weak = weakPairSet({ dictionary, weakQueue, logs, criteria });
  const base = includeUnsaved ? [...ALL_PAIRS] : savedPairs(dictionary);

  let pairs = base;
  let weakFallback = false;
  if (weakOnly) {
    const narrowed = base.filter((pair) => weak.has(pair));
    if (narrowed.length > 0) pairs = narrowed;
    else weakFallback = true;
  }

  const weights = pairs.map((pair) => (weak.has(pair) ? weakWeight : 1));
  return { pairs, weights, weak, weakFallback };
}

/**
 * Draw one pair from a pool, biased by its weights.
 *
 * `avoid` (usually the pair just shown) is skipped when the pool has room to
 * skip it. Returns `null` for an empty pool — the caller shows an empty state
 * rather than crashing.
 */
export function drawPair(
  pool: PairPool,
  rng: RNG = Math.random,
  avoid?: string | null,
): string | null {
  if (pool.pairs.length === 0) return null;
  if (pool.pairs.length === 1) return pool.pairs[0];

  if (avoid && pool.pairs.includes(avoid)) {
    const keptPairs: string[] = [];
    const keptWeights: number[] = [];
    for (let i = 0; i < pool.pairs.length; i++) {
      if (pool.pairs[i] === avoid) continue;
      keptPairs.push(pool.pairs[i]);
      keptWeights.push(pool.weights[i]);
    }
    if (keptPairs.length > 0) return weightedPick(keptPairs, keptWeights, rng);
  }
  return weightedPick(pool.pairs, pool.weights, rng);
}

/**
 * A memo-shaped sequence drawn *from a weighted pool* — so a sequence drill
 * inherits the same weak bias as the single-pair drills, and the same
 * no-adjacent-repeats rule.
 *
 * Stops early (returning a shorter list) only when the pool is empty.
 */
export function drawPairSequence(
  pool: PairPool,
  count: number,
  rng: RNG = Math.random,
): string[] {
  const n = Math.max(0, Math.floor(count));
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const next = drawPair(pool, rng, out.length > 0 ? out[out.length - 1] : null);
    if (next === null) break;
    out.push(next);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Weak-queue resolution streaks
// ---------------------------------------------------------------------------

/** Per-pair consecutive-correct counters for the current session. */
export type StreakMap = Readonly<Record<string, number>>;

/** Result of {@link recordStreak}. */
export interface StreakResult {
  streaks: Record<string, number>;
  /** True on the rep that completes a {@link RESOLVE_STREAK}-long run. */
  resolved: boolean;
}

/**
 * Fold one graded rep into the session streak map.
 *
 * A wrong answer (or an ungraded one, `correct === null`) resets the pair's
 * counter. Reaching {@link RESOLVE_STREAK} reports `resolved` once and starts
 * the count again, so a pair re-added mid-session can be cleared again.
 */
export function recordStreak(
  streaks: StreakMap,
  pair: string,
  correct: boolean | null,
): StreakResult {
  const next = { ...streaks };
  if (correct !== true) {
    next[pair] = 0;
    return { streaks: next, resolved: false };
  }
  const count = (streaks[pair] ?? 0) + 1;
  if (count >= RESOLVE_STREAK) {
    next[pair] = 0;
    return { streaks: next, resolved: true };
  }
  next[pair] = count;
  return { streaks: next, resolved: false };
}

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

/** How much of what the user has actually met is written down. */
export interface CoverageReport {
  /** Pairs with a non-blank word. */
  savedCount: number;
  /** Distinct pairs that appear in the logs. */
  encounteredCount: number;
  /** Encountered pairs with no association yet, most recently met first. */
  missing: string[];
}

/**
 * Which pairs practice has thrown at the user that the dictionary still has no
 * word for. This is the to-do list that drives organic dictionary growth.
 */
export function coverageReport(
  dictionary: Readonly<Record<string, PairAssociation>>,
  logs: readonly PairLog[],
): CoverageReport {
  const lastSeen = new Map<string, number>();
  for (let i = 0; i < logs.length; i++) lastSeen.set(logs[i].pair, i);

  const missing = [...lastSeen.entries()]
    .filter(([pair]) => !hasWord(dictionary, pair))
    .sort((a, b) => b[1] - a[1])
    .map(([pair]) => pair);

  return {
    savedCount: savedPairs(dictionary).length,
    encounteredCount: lastSeen.size,
    missing,
  };
}

// ---------------------------------------------------------------------------
// Dictionary table: search + sort
// ---------------------------------------------------------------------------

/** Sort orders offered by the dictionary manager. */
export type DictionarySort = 'alpha' | 'recent' | 'weakest';

/** One rendered dictionary row. */
export interface DictionaryRow {
  pair: string;
  word: string;
  note: string;
  createdAt: string;
  updatedAt: string;
  stats: PairStats | null;
  weak: boolean;
}

/** Inputs for {@link dictionaryRows}. */
export interface DictionaryRowOptions {
  dictionary: Readonly<Record<string, PairAssociation>>;
  stats?: ReadonlyMap<string, PairStats>;
  weak?: ReadonlySet<string>;
  /** Free-text filter over pair, word and note. */
  query?: string;
  sort?: DictionarySort;
}

/** Case-insensitive substring match over the pair, the word and the note. */
export function matchesQuery(row: DictionaryRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return true;
  return (
    row.pair.toLowerCase().includes(q) ||
    row.word.toLowerCase().includes(q) ||
    row.note.toLowerCase().includes(q)
  );
}

/**
 * Filter + sort the dictionary for display.
 *
 * `'weakest'` puts flagged pairs first, then the slowest, then the least
 * accurate; pairs never drilled sink to the bottom (no evidence = not weak).
 */
export function dictionaryRows(options: DictionaryRowOptions): DictionaryRow[] {
  const { dictionary, stats, weak, query = '', sort = 'alpha' } = options;

  const rows: DictionaryRow[] = Object.values(dictionary)
    .map((entry) => ({
      pair: entry.pair,
      word: entry.word ?? '',
      note: entry.note ?? '',
      createdAt: entry.createdAt ?? '',
      updatedAt: entry.updatedAt ?? '',
      stats: stats?.get(entry.pair) ?? null,
      weak: weak?.has(entry.pair) ?? false,
    }))
    .filter((row) => matchesQuery(row, query));

  const byPair = (a: DictionaryRow, b: DictionaryRow) => a.pair.localeCompare(b.pair);

  switch (sort) {
    case 'recent':
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || byPair(a, b));
    case 'weakest':
      return rows.sort((a, b) => {
        if (a.weak !== b.weak) return a.weak ? -1 : 1;
        const aHas = a.stats !== null;
        const bHas = b.stats !== null;
        if (aHas !== bHas) return aHas ? -1 : 1;
        if (a.stats && b.stats) {
          if (a.stats.recentAccuracy !== b.stats.recentAccuracy) {
            return a.stats.recentAccuracy - b.stats.recentAccuracy;
          }
          if (a.stats.recentMeanMs !== b.stats.recentMeanMs) {
            return b.stats.recentMeanMs - a.stats.recentMeanMs;
          }
        }
        return byPair(a, b);
      });
    default:
      return rows.sort(byPair);
  }
}

// ---------------------------------------------------------------------------
// Session bookkeeping
// ---------------------------------------------------------------------------

/**
 * One rep the user has done in the current session.
 *
 * A rep on a pair with no association is an *encounter*, not a timed rep: the
 * drills do not clock those (there is nothing to retrieve), so they arrive here
 * with `latencyMs: 0` and are kept out of every latency average.
 */
export interface SessionRep {
  pair: string;
  latencyMs: number;
  /** `null` for encounters — a pair with no word is not answered, only met. */
  correct: boolean | null;
  hadAssociation: boolean;
}

/** Rolled-up numbers for the stat bar. */
export interface SessionSummary {
  reps: number;
  /** Mean over the timed reps only; 0 when there were none. */
  meanMs: number;
  /** Accuracy over graded reps; `null` when nothing was graded. */
  accuracy: number | null;
  /** How many reps hit a pair with no association. */
  unsaved: number;
  /** Reps `meanMs` is based on — those on a pair that had a word. */
  timed: number;
  /** True when the mean latency is at or under the target. */
  onTarget: boolean;
}

/** Aggregate the session so far. Empty sessions report zeros, never NaN. */
export function summarize(reps: readonly SessionRep[], targetMs: number): SessionSummary {
  if (reps.length === 0) {
    return { reps: 0, meanMs: 0, accuracy: null, unsaved: 0, timed: 0, onTarget: true };
  }
  let total = 0;
  let timed = 0;
  let graded = 0;
  let right = 0;
  let unsaved = 0;
  for (const rep of reps) {
    if (rep.hadAssociation) {
      total += rep.latencyMs;
      timed += 1;
    } else {
      unsaved += 1;
    }
    if (rep.correct !== null) {
      graded += 1;
      if (rep.correct) right += 1;
    }
  }
  const meanMs = timed === 0 ? 0 : total / timed;
  return {
    reps: reps.length,
    meanMs,
    accuracy: graded === 0 ? null : right / graded,
    unsaved,
    timed,
    onTarget: timed === 0 || meanMs <= targetMs,
  };
}

/** One row of the end-of-session breakdown, worst first. */
export interface SessionRow {
  pair: string;
  count: number;
  /** Mean over this pair's timed reps; 0 when it was only ever encountered. */
  meanMs: number;
  /** `null` when every rep for this pair was ungraded. */
  accuracy: number | null;
  weak: boolean;
  hadAssociation: boolean;
}

/**
 * Collapse the session's reps to one row per pair, slowest/least accurate
 * first. Feed straight into `<ResultsTable>`.
 */
export function sessionRows(
  reps: readonly SessionRep[],
  weak: ReadonlySet<string> = new Set(),
): SessionRow[] {
  const grouped = new Map<string, SessionRep[]>();
  for (const rep of reps) {
    const list = grouped.get(rep.pair);
    if (list) list.push(rep);
    else grouped.set(rep.pair, [rep]);
  }

  const rows: SessionRow[] = [];
  for (const [pair, list] of grouped) {
    const graded = list.filter((r) => r.correct !== null);
    const timed = list.filter((r) => r.hadAssociation);
    rows.push({
      pair,
      count: list.length,
      meanMs:
        timed.length === 0 ? 0 : timed.reduce((sum, r) => sum + r.latencyMs, 0) / timed.length,
      accuracy:
        graded.length === 0
          ? null
          : graded.filter((r) => r.correct === true).length / graded.length,
      weak: weak.has(pair),
      hadAssociation: list[list.length - 1].hadAssociation,
    });
  }

  rows.sort((a, b) => {
    const aAcc = a.accuracy ?? 1;
    const bAcc = b.accuracy ?? 1;
    if (aAcc !== bAcc) return aAcc - bAcc;
    return b.meanMs - a.meanMs;
  });
  return rows;
}

/**
 * Split one timed block over the pairs it covered.
 *
 * Modes D and PairEncoding time a whole sequence, then log one `PairLog` per
 * pair; the fair per-pair latency is the block time divided by the number of
 * pairs. A zero-pair block yields 0 rather than `Infinity`.
 */
export function perPairLatency(totalMs: number, pairCount: number): number {
  if (pairCount <= 0) return 0;
  return totalMs / pairCount;
}
