/**
 * =============================================================================
 * Tracing input bookkeeping
 * =============================================================================
 *
 * The pure half of the tracing drill: what a one-at-a-time entry looks like as
 * data, how long each target took, and what that says across a session.
 *
 * TIMING AND BACKSPACE
 * --------------------
 * Each accepted keystroke stores its ABSOLUTE timestamp, and a target's time is
 * the gap to the previous surviving keystroke. That definition is what makes
 * backspace behave correctly: deleting a wrong letter also deletes its
 * timestamp, so the time spent on the mistake is charged to the corrected
 * entry rather than vanishing. Typing `A` at 1.0s, `B` at 2.0s, backspacing,
 * then `C` at 3.0s yields deltas of 1.0s and 2.0s — the `C` honestly cost two
 * seconds of tracing.
 *
 * The letters themselves are never keyboard shortcuts. Every A–X keydown during
 * entry is a target and nothing else — `R` is a target, not "retry" — which is
 * why retry/restart live only on the result and summary screens.
 */

import type { PieceType, SpeffzLetter } from '../../cube';
import { mean } from '../../analytics';

// ---------------------------------------------------------------------------
// One typed section
// ---------------------------------------------------------------------------

/** A section of one-at-a-time entry, mid-flight. Treated as immutable. */
export interface TypedSequence {
  letters: SpeffzLetter[];
  /** Absolute timestamp of each surviving keystroke, same length as `letters`. */
  times: number[];
  /** When this section's clock started; the first delta is measured from here. */
  startMs: number;
}

/** An empty section starting now. */
export function startSequence(startMs: number): TypedSequence {
  return { letters: [], times: [], startMs };
}

/** Record a target. */
export function appendLetter(
  seq: TypedSequence,
  letter: SpeffzLetter,
  atMs: number,
): TypedSequence {
  return {
    letters: [...seq.letters, letter],
    times: [...seq.times, atMs],
    startMs: seq.startMs,
  };
}

/**
 * Remove the last target.
 *
 * Its timestamp goes with it, so the next letter typed is timed from the
 * keystroke before the deleted one — the correction carries the cost.
 */
export function backspace(seq: TypedSequence): TypedSequence {
  if (seq.letters.length === 0) return seq;
  return {
    letters: seq.letters.slice(0, -1),
    times: seq.times.slice(0, -1),
    startMs: seq.startMs,
  };
}

/** Per-target times, in ms, aligned with `letters`. */
export function perTargetMs(seq: TypedSequence): number[] {
  return seq.times.map((t, i) => t - (i === 0 ? seq.startMs : seq.times[i - 1]));
}

/** The typed letters as a plain string. */
export function sequenceText(seq: TypedSequence): string {
  return seq.letters.join('');
}

// ---------------------------------------------------------------------------
// Slow targets
// ---------------------------------------------------------------------------

/** One target's cost, at one moment. */
export interface TargetSample {
  letter: SpeffzLetter;
  pieceType: PieceType;
  ms: number;
}

/** A target's cost across a session. */
export interface TargetLatency {
  letter: SpeffzLetter;
  pieceType: PieceType;
  meanMs: number;
  maxMs: number;
  count: number;
}

/**
 * Group samples by (letter, piece type) — the same letter is a different
 * sticker for corners and edges, so they never share a bucket.
 *
 * Sorted slowest mean first.
 */
export function aggregateTargets(samples: readonly TargetSample[]): TargetLatency[] {
  const buckets = new Map<string, TargetSample[]>();
  for (const sample of samples) {
    const key = `${sample.pieceType}:${sample.letter}`;
    const list = buckets.get(key);
    if (list) list.push(sample);
    else buckets.set(key, [sample]);
  }

  const out: TargetLatency[] = [];
  for (const list of buckets.values()) {
    out.push({
      letter: list[0].letter,
      pieceType: list[0].pieceType,
      meanMs: mean(list.map((s) => s.ms)),
      maxMs: Math.max(...list.map((s) => s.ms)),
      count: list.length,
    });
  }
  out.sort((a, b) => b.meanMs - a.meanMs || a.letter.localeCompare(b.letter));
  return out;
}

/** The `n` slowest targets of a session. */
export function slowestTargets(samples: readonly TargetSample[], n = 5): TargetLatency[] {
  return aggregateTargets(samples).slice(0, n);
}

/** Pair a typed section's letters with their times, for aggregation. */
export function samplesOf(seq: TypedSequence, pieceType: PieceType): TargetSample[] {
  const deltas = perTargetMs(seq);
  return seq.letters.map((letter, i) => ({ letter, pieceType, ms: deltas[i] }));
}

// ---------------------------------------------------------------------------
// Session summary
// ---------------------------------------------------------------------------

/** What one finished round contributes. */
export interface TraceRoundStat {
  correct: boolean;
  accuracy: number;
  targetCount: number;
  totalTimeMs: number;
}

/** A tracing session, summarised. */
export interface TraceSessionSummary {
  rounds: number;
  perfect: number;
  /** Mean of the per-round accuracies. */
  accuracy: number;
  meanTimeMs: number;
  /** Mean of the per-round target rates, ignoring rounds that cannot have one. */
  meanTargetsPerSec: number;
  totalTargets: number;
}

/** Targets per second for one round. `0` when the round had no measurable rate. */
export function targetsPerSec(targetCount: number, totalTimeMs: number): number {
  if (totalTimeMs <= 0 || targetCount <= 0) return 0;
  return targetCount / (totalTimeMs / 1000);
}

/** Fold a session's rounds into its summary. */
export function summarizeTraceSession(
  rounds: readonly TraceRoundStat[],
): TraceSessionSummary {
  if (rounds.length === 0) {
    return {
      rounds: 0,
      perfect: 0,
      accuracy: 0,
      meanTimeMs: 0,
      meanTargetsPerSec: 0,
      totalTargets: 0,
    };
  }
  const rates = rounds
    .map((r) => targetsPerSec(r.targetCount, r.totalTimeMs))
    .filter((rate) => rate > 0);

  return {
    rounds: rounds.length,
    perfect: rounds.filter((r) => r.correct).length,
    accuracy: mean(rounds.map((r) => r.accuracy)),
    meanTimeMs: mean(rounds.map((r) => r.totalTimeMs)),
    meanTargetsPerSec: rates.length ? mean(rates) : 0,
    totalTargets: rounds.reduce((sum, r) => sum + r.targetCount, 0),
  };
}
