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
} from './stats';

export {
  accuracyOf,
  emptyLetterStats,
  formatDuration,
  formatMs,
  formatPercent,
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
  weakLetters,
  weakLettersFromLogs,
  weakPairsFromLogs,
  weakWeights,
  weightedPick,
} from './stats';
