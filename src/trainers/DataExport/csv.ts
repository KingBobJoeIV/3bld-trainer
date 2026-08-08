/**
 * =============================================================================
 * CSV generation
 * =============================================================================
 *
 * Pure, dependency-free, and RFC 4180 correct — which matters here because
 * memo error strings contain commas ("edge pair DG recalled as DB, DB as DG"),
 * scrambles contain quotes (`R U R' U'` is fine, but `F2 "slice"` notes are
 * not), and nothing is more annoying than an export that opens crooked.
 *
 * The rules, in full:
 *
 * - `null` / `undefined` become an empty field.
 * - A field is quoted when it contains a comma, a double quote, a CR or LF, or
 *   has leading/trailing whitespace (which spreadsheets would otherwise eat).
 * - Inside a quoted field, `"` is doubled.
 * - Rows end with CRLF, the separator the spec mandates and Excel expects.
 */

import type {
  FloorLog,
  MemoLog,
  PairAssociation,
  PairLog,
  RecognitionLog,
  RecognitionSession,
  TraceLog,
} from '../../storage';
import { sessionsById } from '../../storage';

/** Anything that can go in a cell. */
export type CsvValue = string | number | boolean | null | undefined;

/** Line separator. CRLF per RFC 4180. */
export const CSV_EOL = '\r\n';

const NEEDS_QUOTES = /[",\r\n]/;

/** Escape and, if necessary, quote one field. */
export function escapeCsvField(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  const text =
    typeof value === 'number'
      ? Number.isFinite(value)
        ? String(value)
        : ''
      : typeof value === 'boolean'
        ? value
          ? 'true'
          : 'false'
        : String(value);
  if (text === '') return '';
  if (NEEDS_QUOTES.test(text) || text !== text.trim()) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** One row, already escaped and joined. */
export function toCsvRow(values: readonly CsvValue[]): string {
  return values.map(escapeCsvField).join(',');
}

/**
 * A whole CSV document, header row first.
 *
 * ```ts
 * toCsv(['letter', 'note'], [['A', 'says "hi", loudly']]);
 * // letter,note\r\nA,"says ""hi"", loudly"
 * ```
 */
export function toCsv(headers: readonly string[], rows: readonly CsvValue[][]): string {
  return [toCsvRow(headers), ...rows.map(toCsvRow)].join(CSV_EOL);
}

// ---------------------------------------------------------------------------
// Per-store documents
// ---------------------------------------------------------------------------

/**
 * `letter,pieceType,mode,latencyMs,correct,answerLetter,outcome,input,timestamp,`
 * `sessionId,scope,letters,preset,cube,answerMode,weakOnly,weighted,`
 * `sessionCount,deadlineMs,snapMs,instantMs`
 *
 * The session is **joined onto every row** rather than left as a foreign key.
 * The point of this file is that it opens in a spreadsheet and filters — `cube =
 * scrambled`, `letters = ABCDEFGHIJKL` — without a second table and a lookup, so
 * the config is repeated per rep here even though it is stored once.
 *
 * Reps logged before sessions were recorded leave every session column empty.
 * That is the honest rendering: their setup was never written down, and an empty
 * cell will not be mistaken for "solved cube, A–X".
 */
export function recognitionCsv(
  logs: readonly RecognitionLog[],
  sessions: readonly RecognitionSession[] = [],
): string {
  const byId = sessionsById(sessions);
  return toCsv(
    [
      'letter',
      'pieceType',
      'mode',
      'latencyMs',
      'correct',
      'answerLetter',
      'outcome',
      'input',
      'timestamp',
      'sessionId',
      'scope',
      'letters',
      'preset',
      'cube',
      'answerMode',
      'weakOnly',
      'weighted',
      'sessionCount',
      'deadlineMs',
      'snapMs',
      'instantMs',
    ],
    logs.map((l) => {
      const s = l.sessionId ? byId.get(l.sessionId) : undefined;
      return [
        l.letter,
        l.pieceType,
        l.mode,
        l.latencyMs,
        l.correct,
        l.answerLetter ?? null,
        l.outcome ?? null,
        l.input ?? null,
        l.timestamp,
        l.sessionId ?? null,
        s?.scope ?? null,
        s?.letters ?? null,
        s?.preset ?? null,
        s?.cube ?? null,
        s?.answer ?? null,
        s?.weakOnly ?? null,
        s?.weighted ?? null,
        s?.count ?? null,
        s?.deadlineMs ?? null,
        s?.snapMs ?? null,
        s?.instantMs ?? null,
      ];
    }),
  );
}

/**
 * `id,timestamp,mode,scope,letters,preset,weakOnly,weighted,count,cube,answer,`
 * `deadlineMs,snapMs,instantMs,revealMs,gate,input`
 *
 * One row per session — the same setups the recognition rows carry, without the
 * repetition, for counting how many A–L scrambled sets you actually ran.
 */
export function sessionsCsv(sessions: readonly RecognitionSession[]): string {
  return toCsv(
    [
      'id',
      'timestamp',
      'mode',
      'scope',
      'letters',
      'preset',
      'weakOnly',
      'weighted',
      'count',
      'cube',
      'answer',
      'deadlineMs',
      'snapMs',
      'instantMs',
      'revealMs',
      'gate',
      'input',
    ],
    sessions.map((s) => [
      s.id,
      s.timestamp,
      s.mode,
      s.scope,
      s.letters,
      s.preset,
      s.weakOnly,
      s.weighted,
      s.count,
      s.cube,
      s.answer,
      s.deadlineMs,
      s.snapMs,
      s.instantMs,
      s.revealMs,
      s.gate,
      s.input,
    ]),
  );
}

/** `pair,direction,latencyMs,correct,hadAssociation,word,timestamp` */
export function pairsCsv(
  logs: readonly PairLog[],
  dictionary: Readonly<Record<string, PairAssociation>>,
): string {
  return toCsv(
    ['pair', 'direction', 'latencyMs', 'correct', 'hadAssociation', 'word', 'timestamp'],
    logs.map((l) => [
      l.pair,
      l.direction,
      l.latencyMs,
      l.correct,
      l.hadAssociation,
      dictionary[l.pair]?.word ?? '',
      l.timestamp,
    ]),
  );
}

/** `timestamp,letter,latencyMs,correct,answerLetter` — keyboard-floor reps. */
export function floorCsv(logs: readonly FloorLog[]): string {
  return toCsv(
    ['timestamp', 'letter', 'latencyMs', 'correct', 'answerLetter'],
    logs.map((l) => [l.timestamp, l.letter, l.latencyMs, l.correct, l.answerLetter ?? '']),
  );
}

/**
 * `timestamp,scramble,pieceType,targets,answer,correct,accuracy,totalTimeMs,`
 * `targetCount,cycleBreaks`
 */
export function tracesCsv(logs: readonly TraceLog[]): string {
  return toCsv(
    [
      'timestamp',
      'scramble',
      'pieceType',
      'targets',
      'answer',
      'correct',
      'accuracy',
      'totalTimeMs',
      'targetCount',
      'cycleBreaks',
    ],
    logs.map((l) => [
      l.timestamp,
      l.scramble,
      l.pieceType,
      l.targets,
      l.answer,
      l.correct,
      l.accuracy,
      l.totalTimeMs,
      l.targetCount,
      l.cycleBreaks,
    ]),
  );
}

/** Milliseconds to seconds, 2dp, `null` passed through as an empty field. */
function toSeconds(ms: number | null | undefined): number | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  return Math.round(ms / 10) / 100;
}

/**
 * `timestamp,mode,scope,scramble,cornerTargets,edgeTargets,cornerTargetCount,`
 * `edgeTargetCount,cornerMemoTimeSec,edgeMemoTimeSec,totalMemoTimeSec,`
 * `recallAccuracy,perfectRecall,errors`
 *
 * Times are seconds (that is how a cuber reads them); `errors` is the list
 * joined with `;` inside one quoted field.
 */
export function memosCsv(logs: readonly MemoLog[]): string {
  return toCsv(
    [
      'timestamp',
      'mode',
      'scope',
      'scramble',
      'cornerTargets',
      'edgeTargets',
      'cornerTargetCount',
      'edgeTargetCount',
      'cornerMemoTimeSec',
      'edgeMemoTimeSec',
      'totalMemoTimeSec',
      'recallAccuracy',
      'perfectRecall',
      'errors',
    ],
    logs.map((l) => [
      l.timestamp,
      l.mode,
      l.scope,
      l.scramble,
      l.cornerTargets,
      l.edgeTargets,
      l.cornerTargetCount,
      l.edgeTargetCount,
      toSeconds(l.cornerMemoTimeMs),
      toSeconds(l.edgeMemoTimeMs),
      toSeconds(l.totalMemoTimeMs),
      l.recallAccuracy,
      l.perfectRecall,
      (l.errors ?? []).join('; '),
    ]),
  );
}
