/**
 * =============================================================================
 * JSON import
 * =============================================================================
 *
 * Validation is pure and strict-but-forgiving: the file as a whole is rejected
 * only when it is not a bundle at all. Individual malformed records are dropped
 * and counted, so one corrupt log cannot cost you the other 4 000.
 *
 * The merge is **additive and id-keyed**. A record whose `id` already exists is
 * skipped, so importing the same file twice is a no-op and importing an older
 * backup on top of newer data only fills in the gaps. Nothing is ever deleted.
 *
 * It goes through the documented storage API only — `append*Logs`,
 * `setPairDictionary`, `addWeakPair` — so `src/storage` stays untouched.
 *
 * Two deliberate exclusions, surfaced in the UI:
 * - **Settings are not imported.** They are your live configuration, not data,
 *   and silently replacing your targets mid-session would be hostile.
 * - **Resolved weak pairs are not re-added.** The public queue API can only
 *   open a pair, and reopening ones you have already cleared would be wrong.
 */

import type {
  FloorLog,
  MemoLog,
  PairAssociation,
  PairDictionary,
  PairLog,
  RecognitionLog,
  RecognitionSession,
  TraceLog,
  WeakPairEntry,
} from '../../storage';
import {
  addWeakPair,
  appendFloorLogs,
  appendMemoLogs,
  appendPairLogs,
  appendRecognitionLogs,
  appendRecognitionSessions,
  appendTraceLogs,
  getFloorLogs,
  getMemoLogs,
  getPairDictionary,
  getPairLogs,
  getRecognitionLogs,
  getRecognitionSessions,
  getTraceLogs,
  getWeakPairKeys,
  normalizePair,
  setPairDictionary,
} from '../../storage';

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** A bundle that survived validation, with the junk already removed. */
export interface ValidatedBundle {
  exportedAt: string | null;
  recognitionLogs: RecognitionLog[];
  recognitionSessions: RecognitionSession[];
  pairLogs: PairLog[];
  traceLogs: TraceLog[];
  memoLogs: MemoLog[];
  floorLogs: FloorLog[];
  pairDictionary: PairDictionary;
  weakPairs: WeakPairEntry[];
  /** How many records each store lost to malformed data. */
  dropped: Record<string, number>;
}

/** Either a usable bundle (possibly with warnings) or the reasons it is not. */
export type ValidationResult =
  | { ok: true; bundle: ValidatedBundle; warnings: string[] }
  | { ok: false; errors: string[] };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStamped(value: unknown): value is { id: string; timestamp: string } {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.timestamp === 'string' &&
    value.timestamp.length > 0
  );
}

function num(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRecognitionLog(value: unknown): value is RecognitionLog {
  if (!isStamped(value)) return false;
  const v = value as unknown as RecognitionLog;
  return (
    (v.mode === 'sticker-recognition' ||
      v.mode === 'reverse-recognition' ||
      v.mode === 'snap' ||
      v.mode === 'no-derivation') &&
    (v.pieceType === 'corner' || v.pieceType === 'edge') &&
    typeof v.letter === 'string' &&
    num(v.latencyMs) &&
    typeof v.correct === 'boolean'
  );
}

/**
 * Deliberately lenient about the optional drill-specific fields: a session whose
 * `snapMs` is junk is still worth keeping, because its pool and cube mode are
 * what the reps pointing at it need.
 */
function isRecognitionSession(value: unknown): value is RecognitionSession {
  if (!isStamped(value)) return false;
  const v = value as unknown as RecognitionSession;
  return (
    (v.mode === 'sticker-recognition' ||
      v.mode === 'reverse-recognition' ||
      v.mode === 'snap' ||
      v.mode === 'no-derivation') &&
    (v.scope === 'corner' || v.scope === 'edge' || v.scope === 'mixed') &&
    typeof v.letters === 'string' &&
    (v.cube === 'solved' || v.cube === 'scrambled') &&
    (v.answer === 'position' || v.answer === 'target') &&
    (num(v.count) || v.count === null)
  );
}

function isPairLog(value: unknown): value is PairLog {
  if (!isStamped(value)) return false;
  const v = value as unknown as PairLog;
  return (
    typeof v.pair === 'string' &&
    typeof v.direction === 'string' &&
    num(v.latencyMs) &&
    (typeof v.correct === 'boolean' || v.correct === null) &&
    typeof v.hadAssociation === 'boolean'
  );
}

function isTraceLog(value: unknown): value is TraceLog {
  if (!isStamped(value)) return false;
  const v = value as unknown as TraceLog;
  return (
    (v.pieceType === 'corner' || v.pieceType === 'edge' || v.pieceType === 'full') &&
    typeof v.targets === 'string' &&
    typeof v.answer === 'string' &&
    typeof v.correct === 'boolean' &&
    num(v.accuracy) &&
    num(v.totalTimeMs) &&
    num(v.targetCount)
  );
}

function isMemoLog(value: unknown): value is MemoLog {
  if (!isStamped(value)) return false;
  const v = value as unknown as MemoLog;
  return (
    (v.mode === 'memo' || v.mode === 'sub30' || v.mode === 'accuracy-set') &&
    (v.scope === 'corner' || v.scope === 'edge' || v.scope === 'full') &&
    num(v.totalMemoTimeMs) &&
    num(v.recallAccuracy) &&
    typeof v.perfectRecall === 'boolean' &&
    Array.isArray(v.errors)
  );
}

function isFloorLog(value: unknown): value is FloorLog {
  if (!isStamped(value)) return false;
  const v = value as unknown as FloorLog;
  return typeof v.letter === 'string' && num(v.latencyMs) && typeof v.correct === 'boolean';
}

function isAssociation(value: unknown): value is PairAssociation {
  return (
    isObject(value) &&
    typeof value.word === 'string' &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string'
  );
}

function isWeakPairEntry(value: unknown): value is WeakPairEntry {
  return (
    isObject(value) &&
    typeof value.pair === 'string' &&
    typeof value.addedAt === 'string' &&
    (value.reason === 'manual' || value.reason === 'slow' || value.reason === 'failed')
  );
}

function collect<T>(
  raw: unknown,
  guard: (value: unknown) => value is T,
): { kept: T[]; dropped: number } {
  if (!Array.isArray(raw)) return { kept: [], dropped: 0 };
  const kept: T[] = [];
  let dropped = 0;
  for (const item of raw) {
    if (guard(item)) kept.push(item);
    else dropped += 1;
  }
  return { kept, dropped };
}

/**
 * Check a parsed JSON value against the bundle shape.
 *
 * Pure — no storage access — so it is safe to call on anything a user drops in,
 * and it is what the unit tests exercise.
 */
export function validateBundle(value: unknown): ValidationResult {
  if (!isObject(value)) {
    return { ok: false, errors: ['The file is not a JSON object.'] };
  }

  const known = [
    'recognitionLogs',
    'recognitionSessions',
    'pairLogs',
    'traceLogs',
    'memoLogs',
    'floorLogs',
    'pairDictionary',
    'weakPairs',
  ];
  if (!known.some((key) => key in value)) {
    return {
      ok: false,
      errors: [
        'No 3BLD stores found. Expected at least one of: ' + known.join(', ') + '.',
      ],
    };
  }

  const recognition = collect(value.recognitionLogs, isRecognitionLog);
  const sessions = collect(value.recognitionSessions, isRecognitionSession);
  const pairs = collect(value.pairLogs, isPairLog);
  const traces = collect(value.traceLogs, isTraceLog);
  const memos = collect(value.memoLogs, isMemoLog);
  const floors = collect(value.floorLogs, isFloorLog);
  const weak = collect(value.weakPairs, isWeakPairEntry);

  const dictionary: PairDictionary = {};
  let droppedAssociations = 0;
  if (isObject(value.pairDictionary)) {
    for (const [key, entry] of Object.entries(value.pairDictionary)) {
      const pair = normalizePair(key);
      if (pair.length !== 2 || !isAssociation(entry)) {
        droppedAssociations += 1;
        continue;
      }
      dictionary[pair] = { ...entry, pair };
    }
  }

  const dropped: Record<string, number> = {
    recognitionLogs: recognition.dropped,
    recognitionSessions: sessions.dropped,
    pairLogs: pairs.dropped,
    traceLogs: traces.dropped,
    memoLogs: memos.dropped,
    floorLogs: floors.dropped,
    pairDictionary: droppedAssociations,
    weakPairs: weak.dropped,
  };

  const warnings = Object.entries(dropped)
    .filter(([, n]) => n > 0)
    .map(([store, n]) => `${n} malformed record${n === 1 ? '' : 's'} skipped in ${store}.`);

  if ('settings' in value) {
    warnings.push('Settings are in the file but are never imported — yours are left alone.');
  }

  const total =
    recognition.kept.length +
    sessions.kept.length +
    pairs.kept.length +
    traces.kept.length +
    memos.kept.length +
    floors.kept.length +
    weak.kept.length +
    Object.keys(dictionary).length;
  if (total === 0) {
    return { ok: false, errors: ['The file parsed, but contains no usable records.'] };
  }

  return {
    ok: true,
    warnings,
    bundle: {
      exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : null,
      recognitionLogs: recognition.kept,
      recognitionSessions: sessions.kept,
      pairLogs: pairs.kept,
      traceLogs: traces.kept,
      memoLogs: memos.kept,
      floorLogs: floors.kept,
      pairDictionary: dictionary,
      weakPairs: weak.kept,
      dropped,
    },
  };
}

/** Parse then validate, turning a syntax error into a normal failure. */
export function parseBundle(text: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      errors: [`Not valid JSON: ${error instanceof Error ? error.message : 'parse failed'}`],
    };
  }
  return validateBundle(parsed);
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

/** What one store gained from an import. */
export interface StoreImportReport {
  store: string;
  added: number;
  /** Already present (same id) or deliberately not imported. */
  skipped: number;
  note?: string;
}

/** The outcome of {@link mergeBundle}. */
export interface ImportResult {
  reports: StoreImportReport[];
  totalAdded: number;
}

function mergeLogs<T extends { id: string }>(
  store: string,
  incoming: readonly T[],
  existing: readonly T[],
  append: (records: T[]) => unknown,
): StoreImportReport {
  const seen = new Set(existing.map((r) => r.id));
  const fresh: T[] = [];
  for (const record of incoming) {
    if (seen.has(record.id)) continue;
    seen.add(record.id); // also dedupes within the file itself
    fresh.push(record);
  }
  if (fresh.length > 0) append(fresh);
  return { store, added: fresh.length, skipped: incoming.length - fresh.length };
}

/**
 * Merge a validated bundle into the live stores. Additive only: existing
 * records are never modified or removed.
 */
export function mergeBundle(bundle: ValidatedBundle): ImportResult {
  const reports: StoreImportReport[] = [
    mergeLogs('Recognition logs', bundle.recognitionLogs, getRecognitionLogs(), (r) =>
      appendRecognitionLogs(r),
    ),
    // Same id-keyed merge, so the reps above keep pointing at their setup
    // whichever order the two stores arrive in.
    mergeLogs(
      'Recognition sessions',
      bundle.recognitionSessions,
      getRecognitionSessions(),
      (r) => appendRecognitionSessions(r),
    ),
    mergeLogs('Pair logs', bundle.pairLogs, getPairLogs(), (r) => appendPairLogs(r)),
    mergeLogs('Tracing logs', bundle.traceLogs, getTraceLogs(), (r) => appendTraceLogs(r)),
    mergeLogs('Memo logs', bundle.memoLogs, getMemoLogs(), (r) => appendMemoLogs(r)),
    mergeLogs('Keyboard floor logs', bundle.floorLogs, getFloorLogs(), (r) => appendFloorLogs(r)),
  ];

  // Dictionary: newest `updatedAt` wins, so a restore cannot undo an edit made
  // after the backup was taken.
  const current = getPairDictionary();
  const merged: PairDictionary = { ...current };
  let added = 0;
  let skipped = 0;
  for (const [pair, entry] of Object.entries(bundle.pairDictionary)) {
    const existing = merged[pair];
    if (!existing) {
      merged[pair] = entry;
      added += 1;
      continue;
    }
    if (entry.updatedAt > existing.updatedAt) {
      merged[pair] = entry;
      added += 1;
    } else {
      skipped += 1;
    }
  }
  if (added > 0) setPairDictionary(merged);
  reports.push({
    store: 'Pair dictionary',
    added,
    skipped,
    note: skipped > 0 ? 'kept your newer wording' : undefined,
  });

  // Weak queue: only still-active entries, and only ones not already queued.
  const active = new Set(getWeakPairKeys());
  let queued = 0;
  let queueSkipped = 0;
  for (const entry of bundle.weakPairs) {
    const pair = normalizePair(entry.pair);
    const stillOpen = entry.resolvedAt === null || entry.resolvedAt === undefined;
    if (!pair || !stillOpen || active.has(pair)) {
      queueSkipped += 1;
      continue;
    }
    addWeakPair(pair, entry.reason);
    active.add(pair);
    queued += 1;
  }
  reports.push({
    store: 'Weak pair queue',
    added: queued,
    skipped: queueSkipped,
    note: 'resolved entries are not reopened',
  });

  reports.push({
    store: 'Settings',
    added: 0,
    skipped: 1,
    note: 'never imported — change them on the settings page',
  });

  return { reports, totalAdded: reports.reduce((a, r) => a + r.added, 0) };
}
