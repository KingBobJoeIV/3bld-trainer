/**
 * Public API of the storage layer.
 *
 * Trainer modules should import from `src/storage` (this barrel) only:
 *
 * ```ts
 * import { appendRecognitionLog, useSettings, addWeakPair } from '../../storage';
 * import type { RecognitionLog, Settings } from '../../storage';
 * ```
 *
 * See `types.ts` for the record shapes and `storage.ts` for the generic layer.
 */

export type {
  AnswerInput,
  AnswerMode,
  CubeMode,
  FloorLog,
  MemoLog,
  MemoMode,
  MemoScope,
  PairAssociation,
  PairDrillDirection,
  PairLog,
  PoolPreset,
  RecognitionLog,
  RecognitionMode,
  RecognitionOutcome,
  RecognitionSession,
  SessionScope,
  Settings,
  SpeedLadder,
  TraceLog,
  TraceScope,
  WeakCriteria,
  WeakThresholds,
  WeakPairEntry,
  WeakPairReason,
} from './types';

export type { StoreName } from './storage';
export {
  ALL_STORES,
  LOG_CAP,
  STORAGE_PREFIX,
  STORE_LABELS,
  clearAllStores,
  clearStore,
  exportAll,
  getStore,
  importAll,
  invalidateStore,
  newId,
  nowIso,
  setStore,
  stamp,
  storageAvailable,
  storageKey,
  storeSize,
  subscribeToStore,
  updateStore,
  useStore,
} from './storage';

export type { SettingsPatch } from './settings';
export { DEFAULT_SETTINGS, getSettings, resetSettings, updateSettings, useSettings } from './settings';

export type { NewLog, TimestampedRecord } from './logs';
export {
  appendFloorLog,
  appendFloorLogs,
  appendMemoLog,
  appendMemoLogs,
  appendPairLog,
  appendPairLogs,
  appendRecognitionLog,
  appendRecognitionLogs,
  appendRecognitionSession,
  appendRecognitionSessions,
  appendTraceLog,
  appendTraceLogs,
  clearFloorLogs,
  clearMemoLogs,
  clearPairLogs,
  clearRecognitionLogs,
  clearRecognitionSessions,
  clearTraceLogs,
  getFloorLogs,
  getMemoLogs,
  getPairLogs,
  getRecognitionLogs,
  getRecognitionSessions,
  getTraceLogs,
  isSameLocalDay,
  lastN,
  removeFloorLogs,
  removeMemoLogs,
  removePairLogs,
  removeRecognitionLogs,
  removeRecognitionSessions,
  removeTraceLogs,
  sessionsById,
  todaysLogs,
  updatePairLogs,
  useFloorLogs,
  useMemoLogs,
  usePairLogs,
  useRecognitionLogs,
  useRecognitionSessions,
  useTodaysRepCount,
  useTraceLogs,
} from './logs';

export type { PairDictionary } from './pairDictionary';
export {
  clearPairDictionary,
  deletePairAssociation,
  getPairAssociation,
  getPairDictionary,
  hasPairAssociation,
  normalizePair,
  setPairAssociation,
  setPairDictionary,
  usePairDictionary,
} from './pairDictionary';

export {
  addWeakPair,
  clearWeakPairs,
  getWeakPairHistory,
  getWeakPairKeys,
  getWeakPairs,
  isWeakPair,
  resolveWeakPair,
  toggleWeakPair,
  useWeakPairHistory,
  useWeakPairs,
} from './weakPairs';
