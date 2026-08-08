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

export type {
  KeyboardFloor,
  RecognitionBand,
  RecognitionBandId,
  RecognitionVerdict,
  TraceBand,
  TraceBandId,
} from './benchmarks';

export {
  ASSUMED_FLOOR_MS,
  DERIVATION_MS,
  FLOOR_RANGE_MS,
  FLOOR_SET_SIZE,
  INSTANT_MENTAL_MS,
  INSTANT_RANGE_MS,
  MAX_DERIVATION_SHARE,
  MIN_BENCHMARK_SAMPLES,
  MIN_FLOOR_SAMPLES,
  RECOGNITION_BANDS,
  RECOGNITION_GOAL_MS,
  TRACE_BANDS,
  TRACE_GOAL_SEC_PER_TARGET,
  bandForMental,
  derivationShare,
  instantThresholdMs,
  isPlausibleFloor,
  keyboardFloor,
  meetsRecognitionGoal,
  mentalMs,
  recognitionBand,
  secPerTarget,
  splitSentence,
  traceBand,
  typedMs,
} from './benchmarks';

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
