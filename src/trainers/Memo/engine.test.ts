import { describe, expect, it } from 'vitest';
import type { SpeffzLetter } from '../../cube';
import { gradeSequence, mulberry32, traceWithDetails, scrambleToState, randomScramble } from '../../cube';
import {
  bufferWarning,
  buildAttemptResult,
  describeSectionErrors,
  diffCells,
  formatAttemptLine,
  formatPairs,
  gradeAttempt,
  joinAnswer,
  letterLevelErrors,
  pairLevelErrors,
  prepareAttempt,
  scopeLabel,
  sectionsOf,
  splitMemoTime,
  toMemoLog,
} from './engine';

const L = (s: string): SpeffzLetter[] => [...s] as SpeffzLetter[];

describe('sectionsOf', () => {
  it('orders the full cube corners-first', () => {
    expect(sectionsOf('full')).toEqual(['corner', 'edge']);
    expect(sectionsOf('corner')).toEqual(['corner']);
    expect(sectionsOf('edge')).toEqual(['edge']);
  });

  it('labels scopes', () => {
    expect(scopeLabel('full')).toBe('Full cube');
    expect(scopeLabel('corner')).toBe('Corners');
  });
});

// ---------------------------------------------------------------------------
// Error sentences
// ---------------------------------------------------------------------------

describe('pair-level error strings', () => {
  it('names the pair the way the memo stored it', () => {
    const correct = L('KRDGNF');
    const answer = L('KRDBNF');
    expect(pairLevelErrors('edge', correct, answer)).toEqual(['edge pair DG recalled as DB']);
  });

  it('reports every mismatched pair, and only those', () => {
    const correct = L('KRDGNF');
    const answer = L('KTDGNF');
    expect(pairLevelErrors('corner', correct, answer)).toEqual([
      'corner pair KR recalled as KT',
    ]);
  });

  it('handles an odd final single letter', () => {
    const correct = L('KRD');
    const answer = L('KRG');
    expect(pairLevelErrors('corner', correct, answer)).toEqual(['corner pair D recalled as G']);
  });
});

describe('letter-level error strings', () => {
  it('describes a dropped letter by position', () => {
    const correct = L('KRDGNF');
    const answer = L('KRGNF'); // D dropped
    const grade = gradeSequence(correct, answer);
    expect(letterLevelErrors('edge', correct, grade)).toEqual([
      'edge position 3: missing D',
    ]);
  });

  it('describes an inserted letter by position', () => {
    const correct = L('KRDG');
    const answer = L('KRXDG');
    const grade = gradeSequence(correct, answer);
    expect(letterLevelErrors('corner', correct, grade)).toEqual([
      'corner position 3: extra X',
    ]);
  });

  it('spells a transposition out both ways round', () => {
    const correct = L('KRDG');
    const answer = L('KRGD');
    const grade = gradeSequence(correct, answer);
    expect(grade.errors[0].type).toBe('swapped');
    expect(letterLevelErrors('edge', correct, grade)).toEqual([
      'edge positions 3–4: DG recalled as GD',
    ]);
  });
});

describe('describeSectionErrors', () => {
  it('is silent on a perfect recall', () => {
    const correct = L('KRDG');
    expect(describeSectionErrors('corner', correct, correct, gradeSequence(correct, correct))).toEqual(
      [],
    );
  });

  it('uses pair level when the lengths line up', () => {
    const correct = L('KRDGNF');
    const answer = L('KRDBNF');
    const out = describeSectionErrors('edge', correct, answer, gradeSequence(correct, answer));
    expect(out).toEqual(['edge pair DG recalled as DB']);
  });

  it('falls back to letter level when a letter was dropped', () => {
    const correct = L('KRDGNF');
    const answer = L('KRGNF');
    const out = describeSectionErrors('edge', correct, answer, gradeSequence(correct, answer));
    expect(out).toEqual(['edge position 3: missing D']);
  });

  it('falls back to letter level when a letter was inserted', () => {
    const correct = L('KRDG');
    const answer = L('KRXDG');
    const out = describeSectionErrors('corner', correct, answer, gradeSequence(correct, answer));
    expect(out).toEqual(['corner position 3: extra X']);
  });

  it('names the section, because a letter means two different stickers', () => {
    const correct = L('KRDG');
    const answer = L('KRDB');
    const corner = describeSectionErrors('corner', correct, answer, gradeSequence(correct, answer));
    const edge = describeSectionErrors('edge', correct, answer, gradeSequence(correct, answer));
    expect(corner[0].startsWith('corner ')).toBe(true);
    expect(edge[0].startsWith('edge ')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Diff cells
// ---------------------------------------------------------------------------

describe('diffCells', () => {
  it('marks a clean answer entirely ok', () => {
    const correct = L('KRDG');
    const cells = diffCells(correct, gradeSequence(correct, correct));
    expect(cells).toHaveLength(4);
    expect(cells.every((c) => c.status === 'ok')).toBe(true);
    expect(cells.map((c) => c.got).join('')).toBe('KRDG');
  });

  it('agrees with the grader on how many positions were right', () => {
    const cases: [string, string][] = [
      ['KRDG', 'KRDB'],
      ['KRDG', 'KRGD'],
      ['KRDGNF', 'KRGNF'],
      ['KRDG', 'KRXDG'],
      ['KRDG', 'KR'],
      ['KRDG', 'KRDGXX'],
      ['', 'KR'],
    ];
    for (const [c, a] of cases) {
      const correct = L(c);
      const grade = gradeSequence(correct, L(a));
      const cells = diffCells(correct, grade);
      expect(cells.filter((x) => x.status === 'ok')).toHaveLength(grade.correctCount);
      // Every expected position appears exactly once.
      const covered = cells.filter((x) => x.status !== 'extra').map((x) => x.index);
      expect(covered).toEqual(correct.map((_, i) => i));
    }
  });

  it('renders a swap as two flagged positions', () => {
    const correct = L('KRDG');
    const cells = diffCells(correct, gradeSequence(correct, L('KRGD')));
    expect(cells.map((c) => c.status)).toEqual(['ok', 'ok', 'swapped', 'swapped']);
    expect(cells[2].got).toBe('G');
    expect(cells[3].got).toBe('D');
  });

  it('keeps an extra letter as its own cell with no expectation', () => {
    const correct = L('KRDG');
    const cells = diffCells(correct, gradeSequence(correct, L('KRXDG')));
    const extra = cells.find((c) => c.status === 'extra');
    expect(extra).toBeDefined();
    expect(extra?.got).toBe('X');
    expect(extra?.expected).toBeUndefined();
  });

  it('shows a trailing shortfall as missing', () => {
    const correct = L('KRDG');
    const cells = diffCells(correct, gradeSequence(correct, L('KR')));
    expect(cells.map((c) => c.status)).toEqual(['ok', 'ok', 'missing', 'missing']);
  });
});

// ---------------------------------------------------------------------------
// Timing split
// ---------------------------------------------------------------------------

describe('splitMemoTime', () => {
  it('gives the whole time to the only section in scope', () => {
    expect(splitMemoTime('corner', 12_000, null)).toEqual({
      cornerMemoTimeMs: 12_000,
      edgeMemoTimeMs: null,
    });
    expect(splitMemoTime('edge', 12_000, null)).toEqual({
      cornerMemoTimeMs: null,
      edgeMemoTimeMs: 12_000,
    });
  });

  it('splits a full memo at the marker', () => {
    expect(splitMemoTime('full', 27_800, 11_200)).toEqual({
      cornerMemoTimeMs: 11_200,
      edgeMemoTimeMs: 16_600,
    });
  });

  it('admits it does not know when the marker was never pressed', () => {
    expect(splitMemoTime('full', 27_800, null)).toEqual({
      cornerMemoTimeMs: null,
      edgeMemoTimeMs: null,
    });
  });

  it('never produces a negative edge time from a late marker', () => {
    const split = splitMemoTime('full', 10_000, 12_000);
    expect(split.cornerMemoTimeMs).toBe(10_000);
    expect(split.edgeMemoTimeMs).toBe(0);
  });
});

describe('joinAnswer', () => {
  it('separates the halves of a full recall', () => {
    expect(joinAnswer('full', 'KRDG', 'NFJW')).toBe('KRDG | NFJW');
    expect(joinAnswer('corner', 'KRDG', '')).toBe('KRDG');
    expect(joinAnswer('edge', '', 'NFJW')).toBe('NFJW');
  });
});

// ---------------------------------------------------------------------------
// Whole attempts
// ---------------------------------------------------------------------------

function fixedAttempt(seed: number, scope: 'corner' | 'edge' | 'full' = 'full') {
  return prepareAttempt({
    scope,
    cornerBuffer: 'A',
    edgeBuffer: 'B',
    rng: mulberry32(seed),
  });
}

describe('prepareAttempt', () => {
  it('is deterministic for a seeded RNG', () => {
    expect(fixedAttempt(7).scramble).toBe(fixedAttempt(7).scramble);
  });

  it('traces exactly the sections in scope', () => {
    const corners = fixedAttempt(3, 'corner');
    expect(corners.edge).toBeNull();
    expect(corners.edgeTargets).toEqual([]);
    expect(corners.targetCount).toBe(corners.cornerTargets.length);

    const full = fixedAttempt(3, 'full');
    expect(full.corner).not.toBeNull();
    expect(full.edge).not.toBeNull();
    expect(full.targetCount).toBe(full.cornerTargets.length + full.edgeTargets.length);
  });

  it('honours the configured buffers rather than the defaults', () => {
    const scramble = randomScramble(20, mulberry32(11));
    const state = scrambleToState(scramble);
    const custom = prepareAttempt({
      scope: 'full',
      cornerBuffer: 'C',
      edgeBuffer: 'M',
      scramble,
    });
    expect(custom.cornerTargets).toEqual(traceWithDetails(state, 'corner', 'C').targets);
    expect(custom.edgeTargets).toEqual(traceWithDetails(state, 'edge', 'M').targets);
  });

  it('re-uses a supplied scramble verbatim', () => {
    const scramble = randomScramble(20, mulberry32(5));
    expect(prepareAttempt({ scope: 'full', cornerBuffer: 'A', edgeBuffer: 'B', scramble }).scramble).toBe(
      scramble,
    );
  });
});

describe('gradeAttempt', () => {
  it('scores a perfect full recall', () => {
    const attempt = fixedAttempt(21);
    const grade = gradeAttempt(attempt, {
      corner: attempt.cornerTargets.join(''),
      edge: attempt.edgeTargets.join(''),
    });
    expect(grade.perfect).toBe(true);
    expect(grade.accuracy).toBe(1);
    expect(grade.errors).toEqual([]);
  });

  it('parses tolerantly — case, spaces and punctuation', () => {
    const attempt = fixedAttempt(22);
    const messy = formatPairs(attempt.cornerTargets).toLowerCase().replace(/ /g, ', ');
    const grade = gradeAttempt(attempt, {
      corner: messy,
      edge: attempt.edgeTargets.join(''),
    });
    expect(grade.perfect).toBe(true);
  });

  it('pools accuracy over both sections', () => {
    const attempt = fixedAttempt(23);
    const grade = gradeAttempt(attempt, {
      corner: attempt.cornerTargets.join(''),
      edge: '',
    });
    const expected =
      attempt.cornerTargets.length / (attempt.cornerTargets.length + attempt.edgeTargets.length);
    expect(grade.accuracy).toBeCloseTo(expected, 10);
    expect(grade.perfect).toBe(false);
  });

  it('keeps corner and edge mistakes separately labelled', () => {
    const attempt = fixedAttempt(24);
    const bendLast = (t: readonly SpeffzLetter[]) =>
      t.length === 0 ? '' : t.slice(0, -1).join('') + (t[t.length - 1] === 'A' ? 'B' : 'A');
    const grade = gradeAttempt(attempt, {
      corner: bendLast(attempt.cornerTargets),
      edge: bendLast(attempt.edgeTargets),
    });
    expect(grade.errors.some((e) => e.startsWith('corner '))).toBe(true);
    expect(grade.errors.some((e) => e.startsWith('edge '))).toBe(true);
  });
});

describe('buildAttemptResult', () => {
  it('carries the timings, counts and log-ready strings', () => {
    const attempt = fixedAttempt(31);
    const grade = gradeAttempt(attempt, {
      corner: attempt.cornerTargets.join(''),
      edge: attempt.edgeTargets.join(''),
    });
    const result = buildAttemptResult(attempt, grade, {
      totalMemoTimeMs: 27_800,
      cornerLapMs: 11_200,
      retentionDelaySec: 20,
    });

    expect(result.cornerTargets).toBe(attempt.cornerTargets.join(''));
    expect(result.edgeTargets).toBe(attempt.edgeTargets.join(''));
    expect(result.cornerTargetCount).toBe(attempt.cornerTargets.length);
    expect(result.targetCount).toBe(attempt.targetCount);
    expect(result.cornerMemoTimeMs).toBe(11_200);
    expect(result.edgeMemoTimeMs).toBe(16_600);
    expect(result.perfectRecall).toBe(true);
    expect(result.secondsPerTarget).toBeCloseTo(27.8 / attempt.targetCount, 8);
    expect(result.recallAnswer).toBe(
      `${attempt.cornerTargets.join('')} | ${attempt.edgeTargets.join('')}`,
    );
  });

  it('shapes into a MemoLog without inventing a sessionId', () => {
    const attempt = fixedAttempt(32);
    const grade = gradeAttempt(attempt, { corner: '', edge: '' });
    const result = buildAttemptResult(attempt, grade, {
      totalMemoTimeMs: 40_000,
      cornerLapMs: null,
      retentionDelaySec: 20,
    });

    const plain = toMemoLog(result, { mode: 'memo' });
    expect(plain.mode).toBe('memo');
    expect(plain.targetTimeSec).toBeNull();
    expect(plain.metTarget).toBeNull();
    expect('sessionId' in plain).toBe(false);

    const inSet = toMemoLog(result, { mode: 'accuracy-set', sessionId: 'abc' });
    expect(inSet.sessionId).toBe('abc');

    const timed = toMemoLog(result, { mode: 'sub30', targetTimeSec: 30, metTarget: false });
    expect(timed.targetTimeSec).toBe(30);
    expect(timed.metTarget).toBe(false);
  });
});

describe('formatAttemptLine', () => {
  it('renders the requested shape when the split was marked', () => {
    const attempt = fixedAttempt(41);
    const grade = gradeAttempt(attempt, {
      corner: attempt.cornerTargets.join(''),
      edge: attempt.edgeTargets.join(''),
    });
    const result = buildAttemptResult(attempt, grade, {
      totalMemoTimeMs: 27_800,
      cornerLapMs: 11_200,
      retentionDelaySec: 20,
    });
    expect(formatAttemptLine(result)).toBe(
      `Memo: 27.8s · Targets: ${attempt.targetCount} · Accuracy: 100% · Corners: 11.2s · Edges: 16.6s`,
    );
  });

  it('drops the halves when the split was never marked', () => {
    const attempt = fixedAttempt(42);
    const grade = gradeAttempt(attempt, {
      corner: attempt.cornerTargets.join(''),
      edge: attempt.edgeTargets.join(''),
    });
    const result = buildAttemptResult(attempt, grade, {
      totalMemoTimeMs: 30_000,
      cornerLapMs: null,
      retentionDelaySec: 20,
    });
    expect(formatAttemptLine(result)).toBe(
      `Memo: 30.0s · Targets: ${attempt.targetCount} · Accuracy: 100%`,
    );
  });
});

describe('formatPairs', () => {
  it('groups into memo pairs, straddling cycle breaks', () => {
    expect(formatPairs(L('KRBTNF'))).toBe('KR BT NF');
    expect(formatPairs(L('KRBTN'))).toBe('KR BT N');
    expect(formatPairs([])).toBe('');
  });
});

// ---------------------------------------------------------------------------
// Buffer anomalies
// ---------------------------------------------------------------------------

describe('a buffer twisted in place', () => {
  /** Find a scramble whose corner buffer is home but twisted. */
  function findTwistedBuffer(): string {
    for (let seed = 1; seed < 4000; seed++) {
      const scramble = randomScramble(20, mulberry32(seed));
      const trace = traceWithDetails(scrambleToState(scramble), 'corner', 'A');
      if (trace.bufferTwistedInPlace) return scramble;
    }
    throw new Error('no twisted-buffer scramble found');
  }

  it('produces no targets, and is surfaced rather than dropped', () => {
    const scramble = findTwistedBuffer();
    const attempt = prepareAttempt({
      scope: 'full',
      cornerBuffer: 'A',
      edgeBuffer: 'B',
      scramble,
    });

    expect(attempt.corner?.bufferTwistedInPlace).toBe(true);
    // The buffer's own letters never appear as targets…
    expect(attempt.cornerTargets).not.toContain('A');
    // …so the warning is the only way the user learns about it.
    expect(bufferWarning('corner', attempt.corner)).toContain('twisted in place');

    const grade = gradeAttempt(attempt, {
      corner: attempt.cornerTargets.join(''),
      edge: attempt.edgeTargets.join(''),
    });
    // It must not be graded as a missing target.
    expect(grade.perfect).toBe(true);

    const result = buildAttemptResult(attempt, grade, {
      totalMemoTimeMs: 30_000,
      cornerLapMs: null,
      retentionDelaySec: 20,
    });
    expect(result.bufferAnomaly).toBe(true);
  });

  it('says "flipped" for edges and nothing at all when the buffer is fine', () => {
    const attempt = fixedAttempt(101);
    if (attempt.edge?.bufferFlippedInPlace) {
      expect(bufferWarning('edge', attempt.edge)).toContain('flipped in place');
    } else {
      expect(bufferWarning('edge', attempt.edge)).toBeNull();
    }
    expect(bufferWarning('corner', null)).toBeNull();
  });
});

describe('cycles[0] is not assumed to be the buffer cycle', () => {
  it('finds at least one scramble whose first traced cycle is a break', () => {
    let sawBreakFirst = false;
    for (let seed = 1; seed < 3000 && !sawBreakFirst; seed++) {
      const scramble = randomScramble(20, mulberry32(seed));
      const trace = traceWithDetails(scrambleToState(scramble), 'corner', 'A');
      if (trace.cycles.length > 0 && trace.cycles[0].isBreak) sawBreakFirst = true;
    }
    expect(sawBreakFirst).toBe(true);
  });
});
