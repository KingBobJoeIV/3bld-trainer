/**
 * =============================================================================
 * Accuracy-set summary
 * =============================================================================
 *
 * A set is N full-cube memo attempts run back to back. What matters afterwards
 * is the MEDIAN, not the best: one lucky 24-second memo says nothing about
 * whether you can hold a memo reliably, and the mean is dragged around by a
 * single disaster. The median is the number the summary screen shouts.
 *
 * "Sub-30" and "sub-35" here are counted on memo TIME alone; whether those
 * attempts were also recalled perfectly is the separate `perfectCount`. Keeping
 * them apart is the point of the mode — speed and accuracy are read together,
 * never blended into one score.
 */

import { mean, median } from '../../analytics';

/** The per-attempt facts a summary needs. Structurally satisfied by `MemoLog`. */
export interface SetAttemptStat {
  totalMemoTimeMs: number;
  perfectRecall: boolean;
  recallAccuracy: number;
  /** In-scope targets for that attempt (corners + edges). */
  targetCount: number;
}

/** Everything the final screen shows. */
export interface SetSummary {
  count: number;
  medianMemoMs: number;
  meanMemoMs: number;
  bestMemoMs: number;
  worstMemoMs: number;
  perfectCount: number;
  /** `perfectCount / count`, in [0, 1]. */
  perfectRate: number;
  /** Mean of the per-attempt recall accuracies. */
  meanAccuracy: number;
  /** Attempts with a memo time at or under 30s / 35s. */
  sub30Count: number;
  sub35Count: number;
  meanTargetCount: number;
}

const EMPTY: SetSummary = {
  count: 0,
  medianMemoMs: 0,
  meanMemoMs: 0,
  bestMemoMs: 0,
  worstMemoMs: 0,
  perfectCount: 0,
  perfectRate: 0,
  meanAccuracy: 0,
  sub30Count: 0,
  sub35Count: 0,
  meanTargetCount: 0,
};

/** Count attempts whose memo time is at or under `seconds`. */
export function countUnder(attempts: readonly SetAttemptStat[], seconds: number): number {
  return attempts.filter((a) => a.totalMemoTimeMs <= seconds * 1000).length;
}

/** Fold a set's attempts into its summary. An empty set summarises to zeros. */
export function summarizeSet(attempts: readonly SetAttemptStat[]): SetSummary {
  if (attempts.length === 0) return { ...EMPTY };
  const times = attempts.map((a) => a.totalMemoTimeMs);
  const perfectCount = attempts.filter((a) => a.perfectRecall).length;

  return {
    count: attempts.length,
    medianMemoMs: median(times),
    meanMemoMs: mean(times),
    bestMemoMs: Math.min(...times),
    worstMemoMs: Math.max(...times),
    perfectCount,
    perfectRate: perfectCount / attempts.length,
    meanAccuracy: mean(attempts.map((a) => a.recallAccuracy)),
    sub30Count: countUnder(attempts, 30),
    sub35Count: countUnder(attempts, 35),
    meanTargetCount: mean(attempts.map((a) => a.targetCount)),
  };
}

/** The median so far, for the between-attempts interstitial. */
export function runningMedianMs(attempts: readonly SetAttemptStat[]): number | null {
  if (attempts.length === 0) return null;
  return median(attempts.map((a) => a.totalMemoTimeMs));
}
