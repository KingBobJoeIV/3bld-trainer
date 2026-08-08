/**
 * =============================================================================
 * Export bundle: build, name, download
 * =============================================================================
 *
 * The JSON export is one self-describing file:
 *
 * ```json
 * { "exportedAt": "...", "settings": {...}, "recognitionLogs": [...],
 *   "recognitionSessions": [...], "pairLogs": [...], "traceLogs": [...],
 *   "memoLogs": [...], "floorLogs": [...], "pairDictionary": {...},
 *   "weakPairs": [...] }
 * ```
 *
 * `recognitionSessions` is the only store the others join against: each
 * recognition rep's `sessionId` names the setup it was drilled under.
 *
 * It is pretty-printed on purpose: this is a backup a human may need to read,
 * diff or hand-edit, and two megabytes of one-line JSON helps nobody.
 *
 * `weakPairs` carries the FULL history (resolved entries included) so that a
 * restore does not silently reopen pairs you have already cleared.
 */

import type {
  FloorLog,
  MemoLog,
  PairLog,
  RecognitionLog,
  RecognitionSession,
  Settings,
  TraceLog,
  WeakPairEntry,
} from '../../storage';
import type { PairDictionary } from '../../storage';
import {
  getFloorLogs,
  getMemoLogs,
  getPairDictionary,
  getPairLogs,
  getRecognitionLogs,
  getRecognitionSessions,
  getSettings,
  getTraceLogs,
  getWeakPairHistory,
} from '../../storage';
import { localDayKey } from '../../analytics';

/** The shape written by {@link buildBundle} and expected by the importer. */
export interface ExportBundle {
  exportedAt: string;
  settings: Settings;
  recognitionLogs: RecognitionLog[];
  /** The setups behind the recognition reps, joined by `RecognitionLog.sessionId`. */
  recognitionSessions: RecognitionSession[];
  pairLogs: PairLog[];
  traceLogs: TraceLog[];
  memoLogs: MemoLog[];
  /** Keyboard-floor calibration reps — the tax the recognition numbers subtract. */
  floorLogs: FloorLog[];
  pairDictionary: PairDictionary;
  weakPairs: WeakPairEntry[];
}

/** The stores a bundle is made of — what the `use*` hooks hand a component. */
export type BundleParts = Omit<ExportBundle, 'exportedAt'>;

/** Stamp a set of already-read stores as a bundle. Pure. */
export function bundleFrom(parts: BundleParts, now: Date = new Date()): ExportBundle {
  return { exportedAt: now.toISOString(), ...parts };
}

/** Everything this app has persisted, read straight from storage. */
export function buildBundle(now: Date = new Date()): ExportBundle {
  return bundleFrom(
    {
      settings: getSettings(),
      recognitionLogs: getRecognitionLogs(),
      recognitionSessions: getRecognitionSessions(),
      pairLogs: getPairLogs(),
      traceLogs: getTraceLogs(),
      memoLogs: getMemoLogs(),
      floorLogs: getFloorLogs(),
      pairDictionary: getPairDictionary(),
      weakPairs: getWeakPairHistory(),
    },
    now,
  );
}

/** Pretty-printed JSON, ready to download. */
export function bundleJson(bundle: ExportBundle): string {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

/** `3bld-export-2026-08-07.json` / `3bld-recognition-2026-08-07.csv`. */
export function exportFilename(kind: string, extension: string, now: Date = new Date()): string {
  const day = localDayKey(now.toISOString()) || 'undated';
  return `3bld-${kind}-${day}.${extension}`;
}

/**
 * Save `text` as a file. Uses a Blob + a synthetic click, the only approach
 * that works in every browser without a server.
 *
 * No-ops outside a DOM (tests, SSR) rather than throwing.
 */
export function downloadText(filename: string, text: string, mime: string): boolean {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } finally {
    // Give the click a tick to start before the URL goes away.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Rough byte size of a string, for the "this file is ~N" hints. */
export function byteSize(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return text.length;
}

/** `1536` -> `'1.5 KB'`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
