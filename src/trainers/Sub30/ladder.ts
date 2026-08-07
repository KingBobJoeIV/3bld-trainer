/**
 * =============================================================================
 * The speed ladder
 * =============================================================================
 *
 * A staircase of memo goals. You stay on a rung until three attempts in a row
 * are BOTH under the target AND perfectly recalled — speed that costs accuracy
 * is not progress — and any miss puts the streak back to zero.
 *
 * The ladder never forces you down. If the last few attempts at a rung show
 * recall falling apart, it says so and offers one keypress to step back; the
 * decision stays with the user.
 *
 * State lives in `settings.speedLadder` (`{ level, streak }`), so it survives
 * reloads. `level` is 1-based: level 1 is the 60s rung.
 */

/** The rungs, in seconds. Level `n` is `LADDER_LEVELS[n - 1]`. */
export const LADDER_LEVELS: readonly number[] = [60, 45, 40, 35, 32, 30, 27];

/** Consecutive clean attempts needed to move up. */
export const ADVANCE_STREAK = 3;

/** How many recent attempts the drop suggestion looks at. */
export const DROP_WINDOW = 5;

/** Below this share of perfect recalls in the window, a drop is suggested. */
export const DROP_THRESHOLD = 0.6;

/** Ladder progress. Mirrors `Settings['speedLadder']`. */
export interface LadderState {
  level: number;
  streak: number;
}

/** What one attempt did to the ladder. */
export interface LadderStep {
  state: LadderState;
  /** True when this attempt moved the user up a rung. */
  advanced: boolean;
  /** True when a streak was broken by this attempt. */
  brokeStreak: boolean;
  /** True when the streak completed but there is no higher rung. */
  atTop: boolean;
}

/** The highest valid level. */
export const MAX_LEVEL = LADDER_LEVELS.length;

/** Force a level into range. Junk (NaN, 0, 99) becomes a usable rung. */
export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 1;
  return Math.max(1, Math.min(MAX_LEVEL, Math.round(level)));
}

/** Target time, in seconds, for a level. */
export function targetForLevel(level: number): number {
  return LADDER_LEVELS[clampLevel(level) - 1];
}

/** One attempt's verdict at the current rung. */
export interface LadderAttempt {
  perfectRecall: boolean;
  /** Memo time was at or under the rung's target. */
  underTarget: boolean;
}

/**
 * Fold one attempt into the ladder.
 *
 * - clean attempt (under target AND perfect) → streak + 1,
 * - streak reaching {@link ADVANCE_STREAK} → next rung, streak back to 0,
 * - anything else → streak back to 0, rung unchanged.
 */
export function applyLadderAttempt(state: LadderState, attempt: LadderAttempt): LadderStep {
  const level = clampLevel(state.level);
  const streak = Math.max(0, Math.floor(state.streak) || 0);
  const clean = attempt.perfectRecall && attempt.underTarget;

  if (!clean) {
    return {
      state: { level, streak: 0 },
      advanced: false,
      brokeStreak: streak > 0,
      atTop: false,
    };
  }

  const next = streak + 1;
  if (next < ADVANCE_STREAK) {
    return { state: { level, streak: next }, advanced: false, brokeStreak: false, atTop: false };
  }
  if (level >= MAX_LEVEL) {
    // Nowhere left to climb: bank the streak and start again on the top rung.
    return { state: { level, streak: 0 }, advanced: false, brokeStreak: false, atTop: true };
  }
  return {
    state: { level: level + 1, streak: 0 },
    advanced: true,
    brokeStreak: false,
    atTop: false,
  };
}

/**
 * Should the app suggest stepping back a rung?
 *
 * Only once there are {@link DROP_WINDOW} attempts to judge on, only when
 * fewer than {@link DROP_THRESHOLD} of them were perfect, and never at level 1
 * (there is nothing gentler to drop to).
 */
export function shouldSuggestDrop(
  recent: readonly { perfectRecall: boolean }[],
  state: LadderState,
): boolean {
  if (clampLevel(state.level) <= 1) return false;
  if (recent.length < DROP_WINDOW) return false;
  const window = recent.slice(-DROP_WINDOW);
  const perfect = window.filter((a) => a.perfectRecall).length;
  return perfect / window.length < DROP_THRESHOLD;
}

/** Step back one rung, clearing the streak. Level 1 stays level 1. */
export function dropLevel(state: LadderState): LadderState {
  return { level: Math.max(1, clampLevel(state.level) - 1), streak: 0 };
}

/** `"Level 3 of 7 · 30s · 2/3 clean"`. */
export function ladderProgressLabel(state: LadderState): string {
  const level = clampLevel(state.level);
  const streak = Math.max(0, Math.min(ADVANCE_STREAK, Math.floor(state.streak) || 0));
  return `Level ${level} of ${MAX_LEVEL} · ${targetForLevel(level)}s · ${streak}/${ADVANCE_STREAK} clean`;
}
