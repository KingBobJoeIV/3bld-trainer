import { describe, expect, it } from 'vitest';
import type { LadderAttempt, LadderState } from './ladder';
import {
  ADVANCE_STREAK,
  DROP_WINDOW,
  LADDER_LEVELS,
  MAX_LEVEL,
  applyLadderAttempt,
  clampLevel,
  dropLevel,
  ladderProgressLabel,
  shouldSuggestDrop,
  targetForLevel,
} from './ladder';

const clean: LadderAttempt = { perfectRecall: true, underTarget: true };
const slow: LadderAttempt = { perfectRecall: true, underTarget: false };
const sloppy: LadderAttempt = { perfectRecall: false, underTarget: true };
const bad: LadderAttempt = { perfectRecall: false, underTarget: false };

/** Fold a run of attempts through the ladder. */
function run(start: LadderState, attempts: LadderAttempt[]): LadderState {
  return attempts.reduce((state, a) => applyLadderAttempt(state, a).state, start);
}

describe('levels', () => {
  it('is 1-based over the published rungs', () => {
    expect(LADDER_LEVELS).toEqual([60, 45, 40, 35, 32, 30, 27]);
    expect(targetForLevel(1)).toBe(60);
    expect(targetForLevel(MAX_LEVEL)).toBe(27);
  });

  it('clamps junk into range rather than throwing', () => {
    expect(clampLevel(0)).toBe(1);
    expect(clampLevel(-4)).toBe(1);
    expect(clampLevel(99)).toBe(MAX_LEVEL);
    expect(clampLevel(Number.NaN)).toBe(1);
    expect(clampLevel(3.4)).toBe(3);
    expect(targetForLevel(999)).toBe(27);
  });
});

describe('advancing', () => {
  it('needs three clean attempts, not two', () => {
    let state: LadderState = { level: 1, streak: 0 };
    let step = applyLadderAttempt(state, clean);
    expect(step.state).toEqual({ level: 1, streak: 1 });
    expect(step.advanced).toBe(false);

    step = applyLadderAttempt(step.state, clean);
    expect(step.state).toEqual({ level: 1, streak: 2 });
    expect(step.advanced).toBe(false);

    step = applyLadderAttempt(step.state, clean);
    expect(step.advanced).toBe(true);
    expect(step.state).toEqual({ level: 2, streak: 0 });
    state = step.state;
    expect(targetForLevel(state.level)).toBe(45);
  });

  it('resets the streak on the way up', () => {
    const state = run({ level: 1, streak: 0 }, [clean, clean, clean]);
    expect(state.streak).toBe(0);
  });

  it('walks the whole ladder with enough clean attempts', () => {
    const attempts = Array<LadderAttempt>((MAX_LEVEL - 1) * ADVANCE_STREAK).fill(clean);
    expect(run({ level: 1, streak: 0 }, attempts)).toEqual({ level: MAX_LEVEL, streak: 0 });
  });
});

describe('missing', () => {
  it('treats a slow-but-perfect attempt as a miss', () => {
    const step = applyLadderAttempt({ level: 3, streak: 2 }, slow);
    expect(step.state).toEqual({ level: 3, streak: 0 });
    expect(step.advanced).toBe(false);
    expect(step.brokeStreak).toBe(true);
  });

  it('treats a fast-but-wrong attempt as a miss — speed without accuracy is not progress', () => {
    const step = applyLadderAttempt({ level: 3, streak: 2 }, sloppy);
    expect(step.state).toEqual({ level: 3, streak: 0 });
  });

  it('never demotes on a miss', () => {
    const step = applyLadderAttempt({ level: 4, streak: 2 }, bad);
    expect(step.state.level).toBe(4);
  });

  it('does not report a broken streak when there was none', () => {
    expect(applyLadderAttempt({ level: 2, streak: 0 }, bad).brokeStreak).toBe(false);
  });

  it('makes a miss mid-streak cost the whole streak', () => {
    const state = run({ level: 1, streak: 0 }, [clean, clean, bad, clean, clean]);
    expect(state).toEqual({ level: 1, streak: 2 });
  });
});

describe('the top rung', () => {
  it('holds instead of climbing past the last level', () => {
    const step = applyLadderAttempt({ level: MAX_LEVEL, streak: ADVANCE_STREAK - 1 }, clean);
    expect(step.advanced).toBe(false);
    expect(step.atTop).toBe(true);
    expect(step.state).toEqual({ level: MAX_LEVEL, streak: 0 });
  });
});

describe('drop suggestion', () => {
  const perfect = { perfectRecall: true };
  const missed = { perfectRecall: false };

  it('stays quiet until there are enough attempts to judge on', () => {
    const four = [missed, missed, missed, missed];
    expect(four).toHaveLength(DROP_WINDOW - 1);
    expect(shouldSuggestDrop(four, { level: 4, streak: 0 })).toBe(false);
  });

  it('fires below 60% perfect over the last five', () => {
    // 2/5 perfect = 40%
    const recent = [perfect, missed, perfect, missed, missed];
    expect(shouldSuggestDrop(recent, { level: 4, streak: 0 })).toBe(true);
  });

  it('stays quiet at exactly 60%', () => {
    // 3/5 perfect = 60%, which is not *below* the threshold
    const recent = [perfect, perfect, perfect, missed, missed];
    expect(shouldSuggestDrop(recent, { level: 4, streak: 0 })).toBe(false);
  });

  it('only looks at the last five, not the whole history', () => {
    const recent = [missed, missed, missed, perfect, perfect, perfect, perfect, perfect];
    expect(shouldSuggestDrop(recent, { level: 4, streak: 0 })).toBe(false);
  });

  it('never suggests dropping off the bottom of the ladder', () => {
    const recent = [missed, missed, missed, missed, missed];
    expect(shouldSuggestDrop(recent, { level: 1, streak: 0 })).toBe(false);
  });
});

describe('dropLevel', () => {
  it('steps back one rung and clears the streak', () => {
    expect(dropLevel({ level: 5, streak: 2 })).toEqual({ level: 4, streak: 0 });
  });

  it('bottoms out at level 1', () => {
    expect(dropLevel({ level: 1, streak: 2 })).toEqual({ level: 1, streak: 0 });
  });

  it('is a suggestion, not a consequence — nothing in applyLadderAttempt calls it', () => {
    // A run of five disastrous attempts still leaves the level alone.
    const state = run({ level: 5, streak: 0 }, [bad, bad, bad, bad, bad]);
    expect(state.level).toBe(5);
  });
});

describe('ladderProgressLabel', () => {
  it('reads as the user expects', () => {
    expect(ladderProgressLabel({ level: 6, streak: 2 })).toBe('Level 6 of 7 · 30s · 2/3 clean');
    expect(ladderProgressLabel({ level: 1, streak: 0 })).toBe('Level 1 of 7 · 60s · 0/3 clean');
  });

  it('survives a corrupt stored state', () => {
    expect(ladderProgressLabel({ level: 42, streak: -3 })).toBe('Level 7 of 7 · 27s · 0/3 clean');
  });
});
