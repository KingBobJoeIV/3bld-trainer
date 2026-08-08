/**
 * =============================================================================
 * Snap recognition — pure logic
 * =============================================================================
 *
 * The "look away → snap answer" drill. The screen is blank; you press Space (or
 * let it fire by itself); a sticker appears; the FIRST thing out of your mouth
 * or your fingers is the answer. There is no correcting it.
 *
 * WHY IT IS ITS OWN DRILL
 * -----------------------
 * Sticker recognition measures how fast you can *produce* a letter. That is a
 * fair measurement, but it does not distinguish between the two ways of getting
 * there:
 *
 *   association  sticker → letter, with nothing in between
 *   deduction    sticker → face → piece → position → letter
 *
 * Deduction gets you a correct answer in about a second, which looks acceptable
 * in a normal drill and is why it survives. Three things here make it visible
 * instead:
 *
 *   1. A DEADLINE. Past it the card is scored as a miss, so a slow derivation
 *      cannot be quietly banked as a success.
 *   2. THREE OUTCOMES, not two — see {@link SnapOutcome}. A correct answer that
 *      took longer than {@link SnapConfig.snapMs} is `hesitant`: it counts as a
 *      rep you did not actually know.
 *   3. A BLANK GATE between cards, so every card starts from an empty screen
 *      rather than from a rhythm you have settled into.
 *
 * The headline number is therefore the SNAP RATE (instant and correct), not
 * accuracy and not mean latency — both of which a deduction habit can keep
 * looking fine.
 *
 * FIRST-RESPONSE LATENCY
 * ----------------------
 * "R… no, A!" is a miss, and the app only ever sees the `R`: the drill takes one
 * response per card and closes the card on it. That is deliberate. Grading the
 * eventual answer would train searching through candidates, which is the exact
 * habit the drill exists to break.
 *
 * Everything here is pure and synchronous — no React, no storage, no DOM.
 */

import type { PieceType, RNG, SpeffzLetter } from '../../cube';
import { paramFlag, paramNumber } from '../../app/router';
import type { AnswerInput, RecognitionOutcome } from '../../storage';
import { mean, median, percentile } from '../../analytics';
import type { CardItem, DrillConfig } from '../StickerRecognition/shared';
import {
  cardKey,
  configFromParams,
  configLetters,
  cubeModeLabel,
} from '../StickerRecognition/shared';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/** How the answer is given. */
export type SnapInput = 'key' | 'voice';

/** How a card is released onto the blank screen. */
export type SnapGate =
  /** You press Space. Self-paced: you can look away, breathe, then go. */
  | 'space'
  /** The blank interval times itself out. Hands-free, for voice sessions. */
  | 'auto';

/**
 * A snap session's setup: everything a recognition session has, plus the four
 * knobs that make it a snap session.
 */
export interface SnapConfig extends DrillConfig {
  /** At or under this, a correct answer is a `snap`. Above it, `hesitant`. */
  snapMs: number;
  /** No answer by this point scores a `timeout`. `null` disables the deadline. */
  deadlineMs: number | null;
  gate: SnapGate;
  input: SnapInput;
}

/** Snap thresholds offered on the config screen, in ms. */
export const SNAP_MS_CHOICES: readonly number[] = [400, 500, 700, 1000];

/** Deadlines offered on the config screen, in ms. `null` is "no deadline". */
export const DEADLINE_CHOICES: readonly (number | null)[] = [1000, 1500, 2000, 3000, null];

/** Falls back to the user's recognition target when one is not supplied. */
export const DEFAULT_SNAP_MS = 500;

/**
 * 1.5s is the default because it is the point the user's own instruction puts
 * it at: past ~1.5s a correct answer was derived, not recognised.
 */
export const DEFAULT_DEADLINE_MS = 1500;

/** The snap-only defaults, layered over the shared recognition defaults. */
export const DEFAULT_SNAP_CONFIG: Omit<SnapConfig, keyof DrillConfig> = {
  snapMs: DEFAULT_SNAP_MS,
  deadlineMs: DEFAULT_DEADLINE_MS,
  gate: 'space',
  input: 'key',
};

// ---------------------------------------------------------------------------
// Timings
// ---------------------------------------------------------------------------

/**
 * The blank pause between "released" and "sticker on screen", in ms.
 *
 * Randomised on purpose. A fixed delay is a metronome: you learn its beat and
 * start the answer keystroke before you have seen anything, which produces
 * gorgeous latencies and trains nothing. The jitter makes the reveal
 * unpredictable, so the clock only ever starts on a sticker you are looking at.
 */
export const ARM_MIN_MS = 220;
/** @see ARM_MIN_MS */
export const ARM_MAX_MS = 620;

/** How long a `snap`/`hesitant` card's verdict stays up, in ms. */
export const FEEDBACK_MS = 420;
/** How long a `miss`/`timeout` stays up — long enough to read the answer. */
export const FEEDBACK_WRONG_MS = 1200;

/** The blank interval in `auto` gate mode, in ms. */
export const AUTO_GATE_MIN_MS = 500;
/** @see AUTO_GATE_MIN_MS */
export const AUTO_GATE_MAX_MS = 1100;

function between(min: number, max: number, rng: RNG): number {
  return Math.round(min + rng() * (max - min));
}

/** A blank-to-sticker delay. @see ARM_MIN_MS */
export function armDelayMs(rng: RNG = Math.random): number {
  return between(ARM_MIN_MS, ARM_MAX_MS, rng);
}

/** How long the blank screen lasts before `auto` releases the next card. */
export function autoGateDelayMs(rng: RNG = Math.random): number {
  return between(AUTO_GATE_MIN_MS, AUTO_GATE_MAX_MS, rng);
}

/** How long a verdict stays on screen. */
export function feedbackMs(outcome: SnapOutcome): number {
  return outcome === 'snap' || outcome === 'hesitant' ? FEEDBACK_MS : FEEDBACK_WRONG_MS;
}

// ---------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------

/**
 * What one card was worth.
 *
 * - `snap`     — correct, at or inside the snap threshold. The only success.
 * - `hesitant` — correct, but slower. You got there; you did not know it.
 * - `miss`     — wrong. Its speed is irrelevant.
 * - `timeout`  — nothing arrived before the deadline.
 */
export type SnapOutcome = 'snap' | 'hesitant' | 'miss' | 'timeout';

/** Grade one card. `timedOut` wins over everything else. */
export function snapOutcome(options: {
  correct: boolean;
  latencyMs: number;
  snapMs: number;
  timedOut?: boolean;
}): SnapOutcome {
  if (options.timedOut) return 'timeout';
  if (!options.correct) return 'miss';
  return options.latencyMs <= options.snapMs ? 'snap' : 'hesitant';
}

/** Word for an outcome, as shown to the user. */
export function outcomeLabel(outcome: SnapOutcome): string {
  switch (outcome) {
    case 'snap':
      return 'snap';
    case 'hesitant':
      return 'too slow';
    case 'miss':
      return 'wrong';
    case 'timeout':
      return 'no answer';
  }
}

/** Colour class for an outcome — only a `snap` is green. */
export function outcomeTone(outcome: SnapOutcome): 'tone-good' | 'tone-warn' | 'tone-bad' {
  if (outcome === 'snap') return 'tone-good';
  if (outcome === 'hesitant') return 'tone-warn';
  return 'tone-bad';
}

/** True for the one outcome that counts as knowing the sticker. */
export function isSnap(outcome: SnapOutcome): boolean {
  return outcome === 'snap';
}

/**
 * The stored form of an outcome.
 *
 * Snap's four verdicts are the same four events {@link RecognitionOutcome}
 * already names — a threshold was met, a threshold was missed but the answer
 * arrived, a wrong letter, or nothing at all — so they are written under those
 * names rather than adding `snap`/`hesitant`/`miss` as synonyms. That keeps one
 * vocabulary across both drills, so anything grouping reps by outcome works
 * over snap and no-derivation together without a translation table.
 *
 * `snap` and `hesitant` are a verdict against {@link SnapConfig.snapMs}, exactly
 * as `instant` and `direct` are one against no-derivation's `instantMs`. Which
 * threshold applied is on the rep's session record, so nothing is lost: `mode`
 * says which drill, `snapMs` says what the bar was.
 */
export function storedOutcome(outcome: SnapOutcome): RecognitionOutcome {
  switch (outcome) {
    case 'snap':
      return 'instant';
    case 'hesitant':
      return 'direct';
    case 'miss':
      return 'wrong';
    case 'timeout':
      return 'timeout';
  }
}

// ---------------------------------------------------------------------------
// Session records
// ---------------------------------------------------------------------------

/** One answered card, kept in memory for the summary. */
export interface SnapRep {
  letter: SpeffzLetter;
  pieceType: PieceType;
  /** First-response latency: sticker on screen → the response that closed it. */
  latencyMs: number;
  correct: boolean;
  outcome: SnapOutcome;
  /** What the user answered. Absent on a timeout — there was no answer. */
  answerLetter?: string;
  input: AnswerInput;
}

/** Headline numbers for one snap session. */
export interface SnapSummaryData {
  count: number;
  snaps: number;
  hesitant: number;
  misses: number;
  timeouts: number;
  /** `snaps / count` — the number this drill exists to move. */
  snapRate: number;
  /** Correct answers over all cards, deadline included. Deliberately secondary. */
  accuracy: number;
  /** Median first-response latency over every card that got an answer. */
  medianMs: number;
  meanMs: number;
  p90Ms: number;
  /** Median latency of the snaps alone: how fast you are when you do know it. */
  medianSnapMs: number;
  bestMs: number;
}

/** Aggregate a session. Safe on an empty list. */
export function summarizeSnap(reps: readonly SnapRep[]): SnapSummaryData {
  // Timeouts never produced a response, so their latency is the deadline, not a
  // measurement — including it would drag every latency figure around with the
  // deadline setting instead of with the user.
  const answered = reps.filter((r) => r.outcome !== 'timeout').map((r) => r.latencyMs);
  const snaps = reps.filter((r) => r.outcome === 'snap');
  const count = reps.length;
  return {
    count,
    snaps: snaps.length,
    hesitant: reps.filter((r) => r.outcome === 'hesitant').length,
    misses: reps.filter((r) => r.outcome === 'miss').length,
    timeouts: reps.filter((r) => r.outcome === 'timeout').length,
    snapRate: count === 0 ? 0 : snaps.length / count,
    accuracy: count === 0 ? 1 : reps.filter((r) => r.correct).length / count,
    medianMs: median(answered),
    meanMs: mean(answered),
    p90Ms: percentile(answered, 0.9),
    medianSnapMs: median(snaps.map((r) => r.latencyMs)),
    bestMs: answered.length === 0 ? 0 : Math.min(...answered),
  };
}

/** Per-sticker aggregation of one session. */
export interface SnapCardStat {
  key: string;
  letter: SpeffzLetter;
  pieceType: PieceType;
  count: number;
  snaps: number;
  snapRate: number;
  misses: number;
  accuracy: number;
  medianMs: number;
  worstMs: number;
}

/**
 * A sticker is worth drilling again when you did not snap it at least this
 * often. Deliberately blunt: at three or four reps per letter in a session,
 * anything cleverer would be reading noise.
 */
export const SNAP_WEAK_RATE = 0.5;

/** True when this session's row is one to take back to a recognition drill. */
export function isWeakSnapRow(row: SnapCardStat): boolean {
  return row.snapRate < SNAP_WEAK_RATE || row.accuracy < 1;
}

/** One row per (letter, pieceType) seen this session, worst snap rate first. */
export function snapCardStats(reps: readonly SnapRep[]): SnapCardStat[] {
  const grouped = new Map<string, SnapRep[]>();
  for (const rep of reps) {
    const key = cardKey(rep);
    const list = grouped.get(key);
    if (list) list.push(rep);
    else grouped.set(key, [rep]);
  }

  const rows: SnapCardStat[] = [];
  for (const [key, group] of grouped) {
    const answered = group.filter((r) => r.outcome !== 'timeout').map((r) => r.latencyMs);
    const snaps = group.filter((r) => r.outcome === 'snap').length;
    const misses = group.filter((r) => !r.correct).length;
    rows.push({
      key,
      letter: group[0].letter,
      pieceType: group[0].pieceType,
      count: group.length,
      snaps,
      snapRate: snaps / group.length,
      misses,
      accuracy: (group.length - misses) / group.length,
      medianMs: median(answered),
      worstMs: answered.length === 0 ? 0 : Math.max(...answered),
    });
  }
  rows.sort(
    (a, b) => a.snapRate - b.snapRate || b.medianMs - a.medianMs || a.letter.localeCompare(b.letter),
  );
  return rows;
}

/** The cards you snapped least often, worst first. */
export function worstSnapCards(reps: readonly SnapRep[], limit = 6): SnapCardStat[] {
  return snapCardStats(reps)
    .filter(isWeakSnapRow)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Route parameters
// ---------------------------------------------------------------------------

/** `?input=voice|key`. Anything else (including absent) yields `fallback`. */
export function paramInput(params: URLSearchParams, fallback: SnapInput): SnapInput {
  const raw = (params.get('input') ?? '').toLowerCase();
  if (raw === 'voice' || raw === 'speech' || raw === 'mic') return 'voice';
  if (raw === 'key' || raw === 'keyboard' || raw === 'type') return 'key';
  return fallback;
}

/** `?gate=auto|space`. Anything else (including absent) yields `fallback`. */
export function paramGate(params: URLSearchParams, fallback: SnapGate): SnapGate {
  const raw = (params.get('gate') ?? '').toLowerCase();
  if (raw === 'auto' || raw === 'timed') return 'auto';
  if (raw === 'space' || raw === 'manual' || raw === 'self') return 'space';
  return fallback;
}

/**
 * `?deadline=N` in ms, or `?deadline=off|none|0` for no deadline at all.
 * Absent or unparseable yields `fallback`.
 */
export function paramDeadline(params: URLSearchParams, fallback: number | null): number | null {
  const raw = (params.get('deadline') ?? '').toLowerCase();
  if (raw === '') return fallback;
  if (raw === 'off' || raw === 'none' || raw === '0') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Build a snap config from a route query string. The shared recognition
 * parameters (`type`, `letters`, `weak`, `count`, `cube`, `answer`) mean exactly
 * what they mean everywhere else, so a weak-letter deep link from the stats
 * screens lands here unchanged; `snap`, `deadline`, `gate` and `input` are this
 * drill's own.
 *
 * `defaults.snapMs` is where the user's global recognition target comes in, so
 * a session with no `?snap=` still measures against the goal they set.
 */
export function configFromSnapParams(
  params: URLSearchParams,
  defaults: Partial<Pick<SnapConfig, 'snapMs' | 'deadlineMs' | 'gate' | 'input'>> = {},
): SnapConfig {
  const snapMs = defaults.snapMs ?? DEFAULT_SNAP_MS;
  const deadlineMs = defaults.deadlineMs === undefined ? DEFAULT_DEADLINE_MS : defaults.deadlineMs;
  return {
    ...configFromParams(params),
    snapMs: Math.max(1, Math.round(paramNumber(params, 'snap', snapMs))),
    deadlineMs: paramDeadline(params, deadlineMs),
    gate: paramGate(params, defaults.gate ?? DEFAULT_SNAP_CONFIG.gate),
    input: paramInput(params, defaults.input ?? DEFAULT_SNAP_CONFIG.input),
  };
}

/** True when a route carries any parameter this drill would act on. */
export function hasSnapParams(params: URLSearchParams): boolean {
  return (
    params.has('type') ||
    params.has('letters') ||
    params.has('weak') ||
    params.has('count') ||
    params.has('cube') ||
    params.has('answer') ||
    params.has('snap') ||
    params.has('deadline') ||
    params.has('gate') ||
    params.has('input') ||
    paramFlag(params, 'start')
  );
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

function seconds(ms: number): string {
  // Two decimals at most, and no trailing zero: 0.5s, 1.5s, 1.25s.
  return `${Number((ms / 1000).toFixed(2))}s`;
}

/** One line describing a snap session, for the drill subtitle. */
export function snapSubtitle(config: SnapConfig, poolSize: number): string {
  const parts: string[] = [];
  parts.push(config.pieceType === 'mixed' ? 'corners + edges' : `${config.pieceType}s`);
  const cube = cubeModeLabel(config);
  if (cube) parts.push(cube);
  parts.push(
    config.preset === 'all'
      ? 'A–X'
      : config.preset === 'custom'
        ? configLetters(config).join('')
        : config.preset.toUpperCase(),
  );
  if (config.weakOnly) parts.push('weak only');
  parts.push(`snap ≤ ${seconds(config.snapMs)}`);
  parts.push(config.deadlineMs === null ? 'no deadline' : `deadline ${seconds(config.deadlineMs)}`);
  parts.push(config.input === 'voice' ? 'voice' : 'keyboard');
  parts.push(config.gate === 'auto' ? 'auto gate' : 'space gate');
  parts.push(config.count === null ? 'endless' : `${config.count} cards`);
  parts.push(`${poolSize} in pool`);
  return parts.join(' · ');
}

/** The card a rep belongs to, for `cardKey`-style grouping in the UI. */
export function repCard(rep: SnapRep): CardItem {
  return { letter: rep.letter, pieceType: rep.pieceType };
}
