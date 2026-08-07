/**
 * =============================================================================
 * Pair-encoding round logic
 * =============================================================================
 *
 * The bridge between tracing and memo: instead of random pairs, this drill
 * feeds the user the letter sequence a *real* scramble traces to, grouped the
 * way they would group it at the table.
 *
 * Pure and deterministic given an RNG — the component only supplies timing and
 * storage. Odd target counts (parity) leave a trailing single letter; it is
 * displayed as-is and never logged as a pair, because half a pair has no
 * association.
 */

import type { CubeState, RNG, SpeffzLetter } from '../../cube';
import {
  groupIntoPairs,
  randomScramble,
  scrambleToState,
  traceCorners,
  traceEdges,
} from '../../cube';

/** Which piece types a round covers. */
export type EncodingScope = 'corner' | 'edge' | 'full';

/** Default number of rounds in a session. */
export const DEFAULT_ROUND_COUNT = 5;

/** One visually separated block of the memo. */
export interface EncodingGroup {
  kind: 'corner' | 'edge';
  /** Display tokens in memo order; the last one may be a single letter. */
  tokens: string[];
}

/** A generated round: the scramble, the trace, and how to show it. */
export interface EncodingRound {
  scramble: string;
  scope: EncodingScope;
  groups: EncodingGroup[];
  /** Every token across every group, in memo order. */
  tokens: string[];
  /** Only real two-letter pairs — the ones that get a `PairLog`. */
  pairs: string[];
  /** Trailing single letters left by parity. Display-only. */
  singles: string[];
}

/** True for a token that is an actual letter pair rather than a parity leftover. */
export function isPairToken(token: string): boolean {
  return token.length === 2;
}

/**
 * Group a traced sequence into the display blocks for a round.
 *
 * `'full'` keeps corners and edges as separate groups so they stay visually
 * apart — that is how the memo is actually held. Empty groups are dropped, so
 * an already-solved piece type simply does not appear.
 */
export function buildRound(
  scope: EncodingScope,
  cornerTargets: readonly SpeffzLetter[],
  edgeTargets: readonly SpeffzLetter[],
  scramble = '',
): EncodingRound {
  const groups: EncodingGroup[] = [];

  if (scope === 'corner' || scope === 'full') {
    const tokens = groupIntoPairs([...cornerTargets]);
    if (tokens.length > 0) groups.push({ kind: 'corner', tokens });
  }
  if (scope === 'edge' || scope === 'full') {
    const tokens = groupIntoPairs([...edgeTargets]);
    if (tokens.length > 0) groups.push({ kind: 'edge', tokens });
  }

  const tokens = groups.flatMap((g) => g.tokens);
  return {
    scramble,
    scope,
    groups,
    tokens,
    pairs: tokens.filter(isPairToken),
    singles: tokens.filter((t) => !isPairToken(t)),
  };
}

/** Buffers + randomness for {@link generateRound}. */
export interface GenerateRoundOptions {
  cornerBuffer: SpeffzLetter;
  edgeBuffer: SpeffzLetter;
  rng?: RNG;
  /** Scramble length in moves. Default 20. */
  scrambleLength?: number;
  /** Reuse a scramble instead of generating one (tests, replays). */
  scramble?: string;
}

/**
 * Scramble -> trace -> pair groups, in one call.
 *
 * A round with no loggable pairs at all (a scramble that traces to nothing in
 * scope) is possible but astronomically unlikely; the caller should still
 * tolerate `pairs.length === 0` by regenerating.
 */
export function generateRound(
  scope: EncodingScope,
  options: GenerateRoundOptions,
): EncodingRound {
  const { cornerBuffer, edgeBuffer, rng = Math.random, scrambleLength = 20 } = options;
  const scramble = options.scramble ?? randomScramble(scrambleLength, rng);
  const state: CubeState = scrambleToState(scramble);
  const cornerTargets = scope === 'edge' ? [] : traceCorners(state, cornerBuffer);
  const edgeTargets = scope === 'corner' ? [] : traceEdges(state, edgeBuffer);
  return buildRound(scope, cornerTargets, edgeTargets, scramble);
}

/**
 * Keep generating until the round has at least one loggable pair.
 * Gives up after `maxTries` and returns the last round regardless.
 */
export function generateUsableRound(
  scope: EncodingScope,
  options: GenerateRoundOptions,
  maxTries = 8,
): EncodingRound {
  let round = generateRound(scope, options);
  for (let i = 1; i < maxTries && round.pairs.length === 0; i++) {
    round = generateRound(scope, { ...options, scramble: undefined });
  }
  return round;
}

// ---------------------------------------------------------------------------
// Rate + selection helpers
// ---------------------------------------------------------------------------

/** Seconds spent per pair. Zero pairs -> 0, never `Infinity`. */
export function encodingRateSec(totalMs: number, pairCount: number): number {
  if (pairCount <= 0) return 0;
  return totalMs / pairCount / 1000;
}

/**
 * Indices of `tokens` that a selection cursor may land on: the real pairs
 * only, since a parity leftover cannot be weak-queued.
 */
export function selectableIndexes(tokens: readonly string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < tokens.length; i++) if (isPairToken(tokens[i])) out.push(i);
  return out;
}

/**
 * Move the selection cursor by `delta` over the selectable tokens, wrapping at
 * both ends. Returns `null` when nothing is selectable.
 *
 * `current === null` starts from the first (delta >= 0) or last token.
 */
export function moveSelection(
  tokens: readonly string[],
  current: number | null,
  delta: number,
): number | null {
  const selectable = selectableIndexes(tokens);
  if (selectable.length === 0) return null;
  if (current === null) return delta >= 0 ? selectable[0] : selectable[selectable.length - 1];
  const at = selectable.indexOf(current);
  if (at === -1) return delta >= 0 ? selectable[0] : selectable[selectable.length - 1];
  const next = (at + delta + selectable.length * Math.abs(delta || 1)) % selectable.length;
  return selectable[next];
}

/**
 * The token a number key selects: `1` is the first *pair*, `2` the second, and
 * so on (parity leftovers are skipped). Returns `null` when out of range.
 */
export function selectionForDigit(tokens: readonly string[], digit: number): number | null {
  const selectable = selectableIndexes(tokens);
  if (digit < 1 || digit > selectable.length) return null;
  return selectable[digit - 1];
}
