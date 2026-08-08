/**
 * Public API of the analytics layer. Everything here is pure and synchronous —
 * safe to call inside render.
 */

export type {
  LetterStats,
  PairStats,
  PerLetterOptions,
  PerPairOptions,
  SeriesPoint,
  WeakCutoffs,
  WeakLetterReport,
  WeakSample,
  WindowTrend,
} from './stats';

export {
  MIN_RELATIVE_SAMPLE,
  accuracyOf,
  compareWindows,
  emptyLetterStats,
  formatDuration,
  formatMs,
  formatPercent,
  isTimedPairRep,
  isWeakSample,
  localDayKey,
  mean,
  median,
  movingAverage,
  movingSeries,
  percentile,
  perLetterStats,
  perPairStats,
  stdev,
  tail,
  weakCutoffs,
  weakLetterReport,
  weakLetters,
  weakLettersFromLogs,
  weakPairsFromLogs,
  weakWeights,
  weightedPick,
} from './stats';
