/**
 * =============================================================================
 * Storage record types
 * =============================================================================
 *
 * Every persisted record in the app is defined here. These shapes are the
 * contract between the shared infrastructure and the individual trainer
 * modules — treat them as frozen. If a trainer needs an extra field, add it as
 * an OPTIONAL property so older records stay valid.
 *
 * Conventions:
 * - `id`        — `crypto.randomUUID()`, unique per record.
 * - `timestamp` — ISO 8601 string (`new Date().toISOString()`).
 * - Durations   — milliseconds (`...Ms`) unless the name says `...Sec`.
 * - Letters     — Speffz letters `A`..`X` (see `src/cube`).
 * - Pairs       — two Speffz letters, uppercase, no separator, e.g. `"KR"`.
 */

import type { PieceType, SpeffzLetter } from '../cube';

// ---------------------------------------------------------------------------
// Recognition
// ---------------------------------------------------------------------------

/** Which recognition drill produced a {@link RecognitionLog}. */
export type RecognitionMode =
  | 'sticker-recognition'
  | 'reverse-recognition'
  | 'snap'
  | 'no-derivation';

/** How an answer was given. Absent on older records, which were all typed. */
export type AnswerInput = 'key' | 'voice';

/**
 * A finer verdict than `correct`, on the drills that draw one.
 *
 * Written by `no-derivation` and `snap`, both of which exist because "correct"
 * hides events that are not the same result at all:
 *
 * - `instant`  — arrived inside the drill's immediate threshold. Associative.
 * - `direct`   — arrived after it but before the deadline. Real recall, still
 *                developing.
 * - `pass`     — the user declared they did not know it, rather than deriving.
 *                `no-derivation` only; snap has no pass key.
 * - `timeout`  — nothing arrived before the deadline.
 * - `wrong`    — a wrong letter: a confusion, not a gap.
 *
 * The two drills use one vocabulary rather than a set of synonyms each, so
 * grouping reps by outcome works across both. Which threshold `instant` was
 * judged against is on the rep's {@link RecognitionSession} — `instantMs` for
 * `no-derivation`, `snapMs` for `snap` (where `instant`/`direct` are the drill's
 * own "snap" and "hesitant").
 *
 * Absent on the two plain recognition modes and on all older records —
 * including every `snap` rep logged before it was persisted. Always read it as
 * optional.
 */
export type RecognitionOutcome = 'instant' | 'direct' | 'pass' | 'timeout' | 'wrong';

/**
 * Which slice of the alphabet a session drew from.
 *
 * Lives here rather than in the trainer because it is now persisted, on
 * {@link RecognitionSession}. `src/trainers/StickerRecognition/shared` re-exports
 * it, so drills keep importing it from there.
 */
export type PoolPreset = 'all' | 'a-l' | 'm-x' | 'custom';

/**
 * What the cube under the highlight looked like.
 *
 * - `'solved'`    — the plain solved cube (the original drill).
 * - `'scrambled'` — a fresh random scramble per card, so the highlight has to be
 *                   found among realistic colour noise.
 *
 * Only the *sticker* trainer offers this; reverse recognition always clicks on a
 * solved cube.
 */
export type CubeMode = 'solved' | 'scrambled';

/**
 * What a card asked for.
 *
 * - `'position'` — the Speffz letter of the highlighted POSITION. On a solved
 *   cube this is the only possibility.
 * - `'target'`   — the letter of where the sticker *currently sitting* in the
 *   highlighted position belongs. Single-sticker tracing.
 *
 * This is the distinction that makes a rep unreadable without its session: in
 * `scrambled` + `target` a rep is filed under the target letter, which looks
 * exactly like an ordinary position rep.
 */
export type AnswerMode = 'position' | 'target';

/**
 * Which pieces a session drew from. `'mixed'` draws corners AND edges, so it is
 * broader than any single rep's `pieceType`.
 *
 * Structurally identical to `DrillPieceType` in `src/app/router` — declared
 * separately so the storage layer does not depend on the router.
 */
export type SessionScope = 'corner' | 'edge' | 'mixed';

/**
 * The setup one recognition session ran with.
 *
 * Written ONCE per session — on its first rep — and pointed at by every rep's
 * {@link RecognitionLog.sessionId}. It is a separate record rather than eight
 * more fields on each rep because reps are capped at 20 000 (`LOG_CAP`) and
 * copying the config onto all of them would roughly double the recognition
 * store, for data that is identical across a whole session. The CSV export
 * joins the two back together, so an external viewer still gets flat rows.
 *
 * Nothing derivable from the reps is duplicated here: rep count, end time,
 * accuracy and latencies all come from grouping the logs by `sessionId`.
 */
export interface RecognitionSession {
  id: string;
  /** When the session's first rep was logged. */
  timestamp: string;
  mode: RecognitionMode;
  /** The pieces drawn from — `'mixed'` means both. */
  scope: SessionScope;
  /** The pool, in Speffz order, e.g. `"ABCDEFGHIJKL"`. Always the full list. */
  letters: string;
  /** Which pool button produced {@link letters}. */
  preset: PoolPreset;
  /** Restricted to letters currently flagged weak. */
  weakOnly: boolean;
  /** Weak letters sampled more often than the rest. */
  weighted: boolean;
  /** Cards the session was set to run; `null` is endless. */
  count: number | null;
  cube: CubeMode;
  /** The *effective* answer mode — always `'position'` on a solved cube. */
  answer: AnswerMode;
  /** `snap` / `no-derivation`: the deadline in ms. `null` is snap's "no deadline". */
  deadlineMs?: number | null;
  /** `snap`: at or under this, a correct answer is a snap rather than hesitant. */
  snapMs?: number;
  /** `no-derivation`: at or under this, a correct answer is `instant`. */
  instantMs?: number;
  /** `no-derivation`: how long a failed card's answer was held on screen, in ms. */
  revealMs?: number;
  /** `snap`: how the next card was released (`'space'` or `'auto'`). */
  gate?: string;
  /** `snap`: keyboard or voice. */
  input?: AnswerInput;
}

/**
 * One recognition rep.
 *
 * - `sticker-recognition` — a sticker is shown, the user types the letter.
 * - `reverse-recognition` — a letter is shown, the user clicks the sticker.
 * - `snap`                — blank screen, then a sticker; the FIRST response is
 *   the answer and it is under a deadline. Kept as its own mode because its
 *   latencies are a different measurement (see `src/trainers/Snap`) and would
 *   otherwise be averaged in with self-paced recognition reps. Its `outcome`
 *   separates a snap from a merely correct answer.
 * - `no-derivation`       — a sticker under a hard deadline with an explicit
 *   "I don't know it" key, so a derived answer is never banked as a success.
 *   Its own mode for the same reason as `snap`. Reps the user marked as typos
 *   are DELETED rather than kept: they are keyboard noise, not learning data.
 */
export interface RecognitionLog {
  id: string;
  timestamp: string;
  mode: RecognitionMode;
  pieceType: PieceType;
  /** The letter that was being drilled (the *correct* answer). */
  letter: SpeffzLetter;
  latencyMs: number;
  correct: boolean;
  /** What the user actually answered, when it differed (or always, if you like). */
  answerLetter?: string;
  /** Keyboard or spoken. Only the `snap` drill offers a choice. */
  input?: AnswerInput;
  /** How the rep ended, when the drill distinguishes more than right/wrong. */
  outcome?: RecognitionOutcome;
  /**
   * The {@link RecognitionSession} this rep belongs to — which tells you the
   * letter pool, cube mode and answer mode it was drilled under.
   *
   * Absent on every rep logged before sessions were recorded. Read those as
   * "setup unknown" rather than assuming the defaults: they are exactly the
   * records whose provenance cannot be recovered.
   */
  sessionId?: string;
}

// ---------------------------------------------------------------------------
// Keyboard floor
// ---------------------------------------------------------------------------

/**
 * One rep of the keyboard-floor calibration: a letter was shown, the same
 * letter was pressed. There is nothing to recognise, so the latency is the
 * user's visual + motor floor — the tax every other typed drill also charges.
 *
 * Its own store rather than a {@link RecognitionMode}, deliberately: these reps
 * are not recognition of anything, and letting them into the recognition logs
 * would put a 0.3s "K" into K's per-letter table and make the alphabet look
 * learned.
 */
export interface FloorLog {
  id: string;
  timestamp: string;
  /** The letter that was displayed (and, when `correct`, the one pressed). */
  letter: SpeffzLetter;
  latencyMs: number;
  correct: boolean;
  /** What was pressed, when it was not the displayed letter. */
  answerLetter?: string;
}

// ---------------------------------------------------------------------------
// Letter pairs
// ---------------------------------------------------------------------------

/** A user-authored word/image for a letter pair. */
export interface PairAssociation {
  /** Two uppercase Speffz letters, e.g. `"KR"`. */
  pair: string;
  /** The memo word/image, e.g. `"kangaroo"`. */
  word: string;
  /** Optional extra detail (scene, sound, disambiguation). */
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/** Which pair drill produced a {@link PairLog}. */
export type PairDrillDirection =
  | 'pair-to-word'
  | 'word-to-pair'
  | 'rapid'
  | 'sequence'
  | 'encoding';

/** One letter-pair rep. */
export interface PairLog {
  id: string;
  timestamp: string;
  /** Two uppercase Speffz letters, e.g. `"KR"`. */
  pair: string;
  direction: PairDrillDirection;
  latencyMs: number;
  /** `null` means the rep was not graded — an encounter with an unencoded pair. */
  correct: boolean | null;
  /** Whether the pair dictionary had an association for this pair at rep time. */
  hadAssociation: boolean;
}

// ---------------------------------------------------------------------------
// Tracing
// ---------------------------------------------------------------------------

/** Scope of a tracing rep. */
export type TraceScope = 'corner' | 'edge' | 'full';

/** One tracing rep (scramble in, target sequence out). */
export interface TraceLog {
  id: string;
  timestamp: string;
  scramble: string;
  pieceType: TraceScope;
  /**
   * Display form of the correct memo, e.g. `"KRBTNF"` for a corner drill or
   * `"KRBTNF | DGJWLP"` for a full one. Use `cornerTargets`/`edgeTargets` for
   * anything you need to parse.
   */
  targets: string;
  /** Correct corner memo, letters only, no separators. Empty for edge-only drills. */
  cornerTargets: string;
  /** Correct edge memo, letters only, no separators. Empty for corner-only drills. */
  edgeTargets: string;
  /** Exactly what the user submitted (raw-ish; letters only is fine). */
  answer: string;
  /** True only for a perfect answer. */
  correct: boolean;
  /** 0..1, from `gradeSequence`. */
  accuracy: number;
  totalTimeMs: number;
  /** Optional per-target split times, same length as the correct target list. */
  perTargetMs?: number[];
  /** Number of correct targets expected (corners + edges). */
  targetCount: number;
  cycleBreaks: number;
}

// ---------------------------------------------------------------------------
// Memo
// ---------------------------------------------------------------------------

/** Which memo drill produced a {@link MemoLog}. */
export type MemoMode = 'memo' | 'sub30' | 'accuracy-set';

/** Which pieces a memo attempt covered. */
export type MemoScope = 'corner' | 'edge' | 'full';

/** One full memo attempt: memorise, wait out a retention delay, recall. */
export interface MemoLog {
  id: string;
  timestamp: string;
  mode: MemoMode;
  scope: MemoScope;
  scramble: string;
  cornerTargets: string;
  edgeTargets: string;
  cornerTargetCount: number;
  edgeTargetCount: number;
  /** Time spent on corner memo, or `null` when corners were out of scope. */
  cornerMemoTimeMs: number | null;
  /** Time spent on edge memo, or `null` when edges were out of scope. */
  edgeMemoTimeMs: number | null;
  totalMemoTimeMs: number;
  /** How long the user had to hold the memo before recall, in seconds. */
  retentionDelaySec: number;
  recallAnswer: string;
  /** 0..1 over all in-scope targets. */
  recallAccuracy: number;
  perfectRecall: boolean;
  /** Human-readable mistakes, e.g. `"edge pair DG recalled as DB"`. */
  errors: string[];
  /** Goal time for timed modes (`sub30`), in seconds. */
  targetTimeSec?: number | null;
  /** Whether the goal time was met. `null` when there was no goal. */
  metTarget?: boolean | null;
  /** Groups the attempts of one `accuracy-set` session together. */
  sessionId?: string;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/**
 * The two numbers a weakness test actually compares against. Both the
 * user-configured {@link WeakCriteria} and the population-derived cutoffs
 * computed from them satisfy this shape.
 */
export interface WeakThresholds {
  /** Above this mean latency (ms) over the recent window, the item is weak. */
  maxAvgLatencyMs: number;
  /** Below this accuracy (0..1) over the recent window, the item is weak. */
  minAccuracy: number;
}

/** Settings that decide when a letter or pair counts as "weak". */
export interface WeakCriteria extends WeakThresholds {
  /** How many recent attempts to judge on. */
  recentWindow: number;
  /**
   * Judge each item against the rest of its own population as well as against
   * the fixed thresholds, so that "weak" stays a short list while your overall
   * times are still above target. See `weakCutoffs` in `analytics/stats`.
   */
  relative: boolean;
  /** In relative mode, roughly what share (0..1) of items to flag. */
  weakestFraction: number;
}

/** Progress through a speed-ladder style drill. */
export interface SpeedLadder {
  level: number;
  streak: number;
}

/** Global, user-editable app settings. */
export interface Settings {
  cornerBuffer: SpeffzLetter;
  edgeBuffer: SpeffzLetter;
  /** Seconds to hold a memo before recall is allowed. */
  retentionDelaySec: number;
  /**
   * Per-rep goal for recognition drills, in ms — a TYPED latency, so it
   * includes the keyboard tax (see `analytics/benchmarks`). The default is
   * 1000ms, which is the real benchmark; the sub-0.5s number it used to be
   * asks for ~0.15s of recognition and mostly measures typing.
   */
  recognitionTargetMs: number;
  /**
   * The measured visual + motor floor from `#/keyboard-floor`, in ms — how long
   * a letter takes to type when there is nothing to recognise. `null` until it
   * has been calibrated, in which case `ASSUMED_FLOOR_MS` stands in.
   */
  keyboardFloorMs: number | null;
  /** When {@link keyboardFloorMs} was last measured (ISO), or `null`. */
  keyboardFloorAt: string | null;
  /** Per-rep goal for pair drills, in ms. */
  pairTargetMs: number;
  /** Goal for a full memo, in seconds. */
  memoTargetSec: number;
  weakCriteria: WeakCriteria;
  speedLadder: SpeedLadder;
  /** Show the correct trace after a tracing rep. */
  revealTraceAfter: boolean;
  /** Surface extra diagnostics (raw state, timings, seeds). */
  debugMode: boolean;
}

// ---------------------------------------------------------------------------
// Weak pair queue
// ---------------------------------------------------------------------------

/** Why a pair entered the weak queue. */
export type WeakPairReason = 'manual' | 'slow' | 'failed';

/** A pair flagged for extra drilling. */
export interface WeakPairEntry {
  /** Two uppercase Speffz letters, e.g. `"KR"`. */
  pair: string;
  addedAt: string;
  reason: WeakPairReason;
  /** ISO timestamp once cleared; `null`/absent while still active. */
  resolvedAt?: string | null;
}
