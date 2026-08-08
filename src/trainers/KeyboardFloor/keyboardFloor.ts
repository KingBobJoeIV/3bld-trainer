/**
 * =============================================================================
 * Keyboard floor — pure logic
 * =============================================================================
 *
 * The control condition for every other typed drill.
 *
 * A sticker rep in this app measures four things and reports one number:
 *
 *     see the sticker → recognise the letter → start the finger → press the key
 *
 * Only the first half is memo. This drill deletes the recognition step — it
 * shows you a giant `K` and asks you to press `K` — so what is left is your
 * visual + motor floor: the tax the trainer charges and the cube does not.
 *
 * With a floor of 0.35s and a sticker median of 0.85s, roughly half a second of
 * that rep was sticker association and no amount of alphabet drilling will move
 * the other 0.35s. Without the floor you cannot tell those apart, which is how
 * a perfectly good 0.4s recognition ends up being chased as if it were slow.
 *
 * WHY THE GAP BETWEEN CARDS
 * -------------------------
 * If the next letter appears the instant you press a key, you settle into a
 * rhythm and start typing before you have read anything. That produces a
 * beautiful median that measures nothing. So each card is preceded by a
 * randomised {@link GAP_MIN_MS}–{@link GAP_MAX_MS} blank, and a key pressed
 * during the blank is a FALSE START: the card is thrown away rather than
 * scored, exactly as in `#/snap`.
 *
 * WHAT COUNTS
 * -----------
 * The floor is the MEDIAN OF THE CORRECT REPS. Wrong keys are reported as an
 * error rate but kept out of the number — a mis-hit is a different event from a
 * slow hit, and a floor is supposed to be the best the hardware and the hand
 * can do, not an average over fumbles.
 *
 * Pure and synchronous — no React, no storage, no DOM.
 */

import type { RNG, SpeffzLetter } from '../../cube';
import { ALL_LETTERS } from '../../cube';
import { paramCount, paramFlag } from '../../app/router';
import {
  FLOOR_SET_SIZE,
  MIN_FLOOR_SAMPLES,
  isPlausibleFloor,
  mean,
  median,
  percentile,
} from '../../analytics';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/** One calibration set's setup. */
export interface FloorConfig {
  /** How many cards to deal. */
  count: number;
}

/** Set lengths offered on the config screen. */
export const COUNT_CHOICES: readonly number[] = [30, 50, 100, 200];

export const DEFAULT_FLOOR_CONFIG: FloorConfig = { count: FLOOR_SET_SIZE };

/** `#/keyboard-floor?count=50`, `#/keyboard-floor?start`. */
export function configFromFloorParams(
  params: URLSearchParams,
  base: Partial<FloorConfig> = {},
): FloorConfig {
  const merged = { ...DEFAULT_FLOOR_CONFIG, ...base };
  return { count: paramCount(params, merged.count) };
}

/** True when the URL is asking to skip the setup screen. */
export function hasFloorParams(params: URLSearchParams): boolean {
  return paramFlag(params, 'start') || params.has('count');
}

// ---------------------------------------------------------------------------
// Timings
// ---------------------------------------------------------------------------

/** Shortest blank between cards, in ms. */
export const GAP_MIN_MS = 150;
/** Longest blank between cards, in ms. */
export const GAP_MAX_MS = 450;

/** A randomised inter-card blank. Jittered so the set cannot be typed to a beat. */
export function gapMs(rng: RNG = Math.random): number {
  return GAP_MIN_MS + Math.floor(rng() * (GAP_MAX_MS - GAP_MIN_MS + 1));
}

/**
 * Nothing pressed by this point and the card is abandoned — a floor rep that
 * takes two seconds was a lapse in attention, not a motor measurement.
 */
export const FLOOR_TIMEOUT_MS = 2000;

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/**
 * The key set: the same A–X the recognition drills answer with, so the floor is
 * measured over the keys it is going to be subtracted from. Y and Z are never
 * asked for by a Speffz drill and would only add two unfamiliar reaches.
 */
export const FLOOR_LETTERS: readonly SpeffzLetter[] = ALL_LETTERS;

/**
 * The next letter, never the one already on screen. A repeat lets the finger
 * stay where it is, which measures something faster than the floor.
 */
export function nextLetter(previous: SpeffzLetter | null, rng: RNG = Math.random): SpeffzLetter {
  const pool = previous ? FLOOR_LETTERS.filter((l) => l !== previous) : FLOOR_LETTERS;
  return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
}

// ---------------------------------------------------------------------------
// Reps
// ---------------------------------------------------------------------------

/** One card of a calibration set. */
export interface FloorRep {
  letter: SpeffzLetter;
  latencyMs: number;
  correct: boolean;
  /** What was pressed, when it was not {@link letter}. */
  answerLetter?: string;
}

/** What a calibration set was worth. */
export interface FloorSummary {
  count: number;
  correct: number;
  errors: number;
  accuracy: number;
  /** Median of the CORRECT reps — the floor itself. */
  medianMs: number;
  meanMs: number;
  p90Ms: number;
  bestMs: number;
}

/** Fold a set into its summary. Empty input gives zeroes, never NaN. */
export function summarizeFloor(reps: readonly FloorRep[]): FloorSummary {
  const hits = reps.filter((r) => r.correct);
  const latencies = hits.map((r) => r.latencyMs);
  return {
    count: reps.length,
    correct: hits.length,
    errors: reps.length - hits.length,
    accuracy: reps.length === 0 ? 1 : hits.length / reps.length,
    medianMs: median(latencies),
    meanMs: mean(latencies),
    p90Ms: percentile(latencies, 0.9),
    bestMs: latencies.length === 0 ? 0 : Math.min(...latencies),
  };
}

/** Why a set was or was not allowed to become the saved floor. */
export type CalibrationStatus = 'ok' | 'too-few' | 'implausible';

/** The decision on whether a set may be saved as the keyboard floor. */
export interface Calibration {
  status: CalibrationStatus;
  /** The floor this set measured, in ms. Only meaningful when `status` is `ok`. */
  ms: number;
  /** Correct reps behind it. */
  samples: number;
  /** One line explaining the decision. */
  reason: string;
}

/**
 * Should this set replace the saved floor?
 *
 * Two guards, both about not poisoning a number every other screen subtracts:
 * too few reps and the median is noise; an implausible median (a 60ms average
 * is faster than a human reaction; an 1800ms one was not a floor set) means
 * something other than calibration happened.
 */
export function calibrationFrom(summary: FloorSummary): Calibration {
  const base = { ms: summary.medianMs, samples: summary.correct };
  if (summary.correct < MIN_FLOOR_SAMPLES) {
    return {
      ...base,
      status: 'too-few',
      reason: `${summary.correct} of ${MIN_FLOOR_SAMPLES} correct reps needed to calibrate.`,
    };
  }
  if (!isPlausibleFloor(summary.medianMs)) {
    return {
      ...base,
      status: 'implausible',
      reason: 'That median is outside the range a keyboard floor can be — not saved.',
    };
  }
  return {
    ...base,
    status: 'ok',
    reason: `Saved as your keyboard floor, from ${summary.correct} correct reps.`,
  };
}

/** Per-letter breakdown, slowest first — the reaches your hand does not like. */
export interface FloorLetterStat {
  letter: SpeffzLetter;
  count: number;
  errors: number;
  meanMs: number;
  medianMs: number;
}

/** One row per letter answered, slowest mean first. */
export function floorLetterStats(reps: readonly FloorRep[]): FloorLetterStat[] {
  const byLetter = new Map<SpeffzLetter, FloorRep[]>();
  for (const rep of reps) {
    const list = byLetter.get(rep.letter);
    if (list) list.push(rep);
    else byLetter.set(rep.letter, [rep]);
  }
  return [...byLetter.entries()]
    .map(([letter, list]) => {
      const hits = list.filter((r) => r.correct).map((r) => r.latencyMs);
      return {
        letter,
        count: list.length,
        errors: list.length - hits.length,
        meanMs: mean(hits),
        medianMs: median(hits),
      };
    })
    .sort((a, b) => b.meanMs - a.meanMs || a.letter.localeCompare(b.letter));
}

/** `'100 cards · A–X · no recognition'` — the drill subtitle. */
export function floorSubtitle(config: FloorConfig): string {
  return `${config.count} cards · A–X · nothing to recognise`;
}
