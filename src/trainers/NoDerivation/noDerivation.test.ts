import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../cube';
import type { CardItem } from '../StickerRecognition/shared';
import {
  DEFAULT_DEADLINE_MS,
  DEFAULT_INSTANT_MS,
  DEFAULT_SET,
  LONG_REVIEW_MAX,
  LONG_REVIEW_MIN,
  MILESTONES,
  RECALL_WEAK_RATE,
  SHORT_REVIEW_MAX,
  SHORT_REVIEW_MIN,
  WRONG_EXTRA_MS,
  configFromRecallParams,
  dropReviewsFrom,
  gradeAnswer,
  hasRecallParams,
  isDerivation,
  isDirectRecall,
  isWeakRecallRow,
  nextMilestone,
  nextPrompt,
  outcomeLabel,
  outcomeTone,
  recallCardStats,
  recallSubtitle,
  revealMsFor,
  scheduleRetry,
  scheduleReviews,
  summarizeRecall,
  worstRecallCards,
} from './noDerivation';
import type { RecallOutcome, RecallRep, ReviewEntry } from './noDerivation';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let step = 0;

function rep(outcome: RecallOutcome, partial: Partial<RecallRep> = {}): RecallRep {
  return {
    letter: 'A',
    pieceType: 'corner',
    latencyMs: outcome === 'instant' ? 600 : outcome === 'timeout' ? 2000 : 1400,
    correct: isDirectRecall(outcome),
    outcome,
    step: step++,
    ...partial,
  };
}

const corner = (letter: string): CardItem =>
  ({ letter, pieceType: 'corner' }) as CardItem;

// ---------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------

describe('gradeAnswer', () => {
  it('splits a correct answer at the instant threshold, inclusive', () => {
    expect(gradeAnswer(true, 999, 1000)).toBe('instant');
    expect(gradeAnswer(true, 1000, 1000)).toBe('instant');
    expect(gradeAnswer(true, 1001, 1000)).toBe('direct');
  });

  it('grades a wrong answer as wrong however fast it was', () => {
    expect(gradeAnswer(false, 120, 1000)).toBe('wrong');
  });
});

describe('outcome categories', () => {
  it('counts only instant and direct as recall', () => {
    expect(isDirectRecall('instant')).toBe(true);
    expect(isDirectRecall('direct')).toBe(true);
    expect(isDirectRecall('pass')).toBe(false);
    expect(isDirectRecall('timeout')).toBe(false);
    expect(isDirectRecall('wrong')).toBe(false);
  });

  it('puts a pass and a timeout in the same bucket', () => {
    expect(isDerivation('pass')).toBe(true);
    expect(isDerivation('timeout')).toBe(true);
    expect(isDerivation('wrong')).toBe(false);
  });

  it('never shows a pass in the wrong-answer colour — passing is the ask', () => {
    expect(outcomeTone('instant')).toBe('tone-good');
    expect(outcomeTone('direct')).toBe('tone-good');
    expect(outcomeTone('pass')).toBe('tone-warn');
    expect(outcomeTone('timeout')).toBe('tone-warn');
    expect(outcomeTone('wrong')).toBe('tone-bad');
  });

  it('has a word for every outcome', () => {
    const all: RecallOutcome[] = ['instant', 'direct', 'pass', 'timeout', 'wrong'];
    for (const outcome of all) expect(outcomeLabel(outcome).length).toBeGreaterThan(0);
  });
});

describe('revealMsFor', () => {
  it('never stops on a correct answer', () => {
    expect(revealMsFor('instant', 750)).toBe(0);
    expect(revealMsFor('direct', 750)).toBe(0);
  });

  it('holds a pass and a timeout for the configured reveal', () => {
    expect(revealMsFor('pass', 750)).toBe(750);
    expect(revealMsFor('timeout', 500)).toBe(500);
  });

  it('holds a wrong answer longer — there are two letters to compare', () => {
    expect(revealMsFor('wrong', 750)).toBe(750 + WRONG_EXTRA_MS);
  });
});

// ---------------------------------------------------------------------------
// Spaced re-injection
// ---------------------------------------------------------------------------

describe('scheduleReviews', () => {
  it('queues a near repeat and a far one, both in range', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 50; i++) {
      const queue = scheduleReviews([], corner('K'), 100, rng);
      expect(queue).toHaveLength(2);
      const [short, long] = queue;
      expect(short.dueAt - 100).toBeGreaterThanOrEqual(SHORT_REVIEW_MIN);
      expect(short.dueAt - 100).toBeLessThanOrEqual(SHORT_REVIEW_MAX);
      expect(long.dueAt - 100).toBeGreaterThanOrEqual(LONG_REVIEW_MIN);
      expect(long.dueAt - 100).toBeLessThanOrEqual(LONG_REVIEW_MAX);
    }
  });

  it('replaces a card’s pending reviews instead of stacking them', () => {
    const rng = mulberry32(1);
    let queue = scheduleReviews([], corner('K'), 0, rng);
    queue = scheduleReviews(queue, corner('K'), 5, rng);
    expect(queue.filter((e) => e.card.letter === 'K')).toHaveLength(2);
    expect(queue.every((e) => e.fromStep === 5)).toBe(true);
  });

  it('leaves other cards alone', () => {
    const rng = mulberry32(2);
    let queue = scheduleReviews([], corner('K'), 0, rng);
    queue = scheduleReviews(queue, corner('R'), 1, rng);
    expect(queue).toHaveLength(4);
  });

  it('treats a corner and an edge of the same letter as different cards', () => {
    const rng = mulberry32(3);
    let queue = scheduleReviews([], { letter: 'K', pieceType: 'corner' }, 0, rng);
    queue = scheduleReviews(queue, { letter: 'K', pieceType: 'edge' }, 0, rng);
    expect(queue).toHaveLength(4);
  });

  it('keeps the queue sorted by due date', () => {
    const rng = mulberry32(9);
    let queue: ReviewEntry[] = [];
    for (const letter of ['A', 'B', 'C', 'D']) queue = scheduleReviews(queue, corner(letter), 0, rng);
    const dues = queue.map((e) => e.dueAt);
    expect([...dues].sort((a, b) => a - b)).toEqual(dues);
  });
});

describe('scheduleRetry', () => {
  it('queues exactly one near-term repeat', () => {
    const queue = scheduleRetry([], corner('K'), 10, mulberry32(4));
    expect(queue).toHaveLength(1);
    expect(queue[0].dueAt).toBeGreaterThan(10);
    expect(queue[0].dueAt).toBeLessThanOrEqual(10 + SHORT_REVIEW_MIN);
  });
});

describe('dropReviewsFrom', () => {
  it('withdraws only the reviews a given prompt scheduled', () => {
    const rng = mulberry32(5);
    let queue = scheduleReviews([], corner('K'), 3, rng);
    queue = scheduleReviews(queue, corner('R'), 4, rng);
    const left = dropReviewsFrom(queue, 3);
    expect(left).toHaveLength(2);
    expect(left.every((e) => e.card.letter === 'R')).toBe(true);
  });
});

describe('nextPrompt', () => {
  const pool = [corner('A'), corner('B'), corner('C'), corner('D')];

  it('prefers a review that has come due', () => {
    const queue: ReviewEntry[] = [{ card: corner('C'), dueAt: 5, fromStep: 0 }];
    const out = nextPrompt(pool, null, queue, 5, corner('A'), mulberry32(1));
    expect(out.card.letter).toBe('C');
    expect(out.fromReview).toBe(true);
    expect(out.queue).toHaveLength(0);
  });

  it('draws from the pool when nothing is due yet', () => {
    const queue: ReviewEntry[] = [{ card: corner('C'), dueAt: 9, fromStep: 0 }];
    const out = nextPrompt(pool, null, queue, 5, corner('A'), mulberry32(1));
    expect(out.fromReview).toBe(false);
    expect(out.queue).toHaveLength(1);
  });

  it('takes the earliest due review first', () => {
    const queue: ReviewEntry[] = [
      { card: corner('B'), dueAt: 2, fromStep: 0 },
      { card: corner('C'), dueAt: 4, fromStep: 0 },
    ];
    const out = nextPrompt(pool, null, queue, 9, null, mulberry32(1));
    expect(out.card.letter).toBe('B');
    expect(out.queue.map((e) => e.card.letter)).toEqual(['C']);
  });

  it('never repeats the previous card back-to-back, and keeps it queued', () => {
    const queue: ReviewEntry[] = [{ card: corner('C'), dueAt: 1, fromStep: 0 }];
    const out = nextPrompt(pool, null, queue, 5, corner('C'), mulberry32(1));
    expect(out.card.letter).not.toBe('C');
    expect(out.fromReview).toBe(false);
    expect(out.queue).toHaveLength(1);
  });

  it('honours the sampling weights on a fresh draw', () => {
    // D weighted 100:1 against the rest — over 200 draws it must dominate.
    const rng = mulberry32(11);
    let ds = 0;
    for (let i = 0; i < 200; i++) {
      if (nextPrompt(pool, [1, 1, 1, 100], [], i, null, rng).card.letter === 'D') ds++;
    }
    expect(ds).toBeGreaterThan(180);
  });
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

describe('summarizeRecall', () => {
  it('is safe on an empty session', () => {
    const summary = summarizeRecall([]);
    expect(summary.count).toBe(0);
    expect(summary.directRate).toBe(0);
    expect(summary.medianDirectMs).toBe(0);
  });

  it('leads with direct recall, not with accuracy', () => {
    const reps = [
      rep('instant'),
      rep('instant'),
      rep('direct'),
      rep('pass'),
      rep('timeout'),
      rep('wrong'),
    ];
    const summary = summarizeRecall(reps);
    expect(summary.count).toBe(6);
    expect(summary.recalled).toBe(3);
    expect(summary.directRate).toBeCloseTo(0.5);
    expect(summary.instantRate).toBeCloseTo(2 / 6);
    expect(summary.derivationRate).toBeCloseTo(2 / 6);
    expect(summary.wrongRate).toBeCloseTo(1 / 6);
  });

  it('measures latency over direct recalls only', () => {
    const reps = [
      rep('instant', { latencyMs: 400 }),
      rep('direct', { latencyMs: 1200 }),
      // Neither of these is a measurement of recall speed.
      rep('pass', { latencyMs: 1900 }),
      rep('timeout', { latencyMs: 2000 }),
    ];
    const summary = summarizeRecall(reps);
    expect(summary.medianDirectMs).toBe(800);
    expect(summary.bestMs).toBe(400);
  });

  it('excludes timeouts from the answered median — a deadline is not a response', () => {
    const reps = [
      rep('instant', { latencyMs: 500 }),
      rep('wrong', { latencyMs: 900 }),
      rep('timeout', { latencyMs: 2000 }),
    ];
    expect(summarizeRecall(reps).medianAnsweredMs).toBe(700);
  });
});

describe('nextMilestone', () => {
  it('walks 80 → 90 → 95 and then stops', () => {
    expect(nextMilestone(0.62)).toBe(MILESTONES[0]);
    expect(nextMilestone(0.85)).toBe(MILESTONES[1]);
    expect(nextMilestone(0.92)).toBe(MILESTONES[2]);
    expect(nextMilestone(0.97)).toBeNull();
  });

  it('treats a milestone exactly hit as cleared', () => {
    expect(nextMilestone(0.8)).toBe(MILESTONES[1]);
  });
});

// ---------------------------------------------------------------------------
// Per-sticker
// ---------------------------------------------------------------------------

describe('recallCardStats', () => {
  it('groups by letter AND piece type, worst direct rate first', () => {
    const rows = recallCardStats([
      rep('instant', { letter: 'A', pieceType: 'corner' }),
      rep('instant', { letter: 'A', pieceType: 'corner' }),
      rep('pass', { letter: 'A', pieceType: 'edge' }),
      rep('pass', { letter: 'N', pieceType: 'corner' }),
      rep('instant', { letter: 'N', pieceType: 'corner' }),
    ]);
    expect(rows.map((r) => r.key)).toEqual(['A:edge', 'N:corner', 'A:corner']);
    expect(rows[0].directRate).toBe(0);
    expect(rows[2].directRate).toBe(1);
  });

  it('counts each failure kind separately', () => {
    const rows = recallCardStats([
      rep('pass', { letter: 'K' }),
      rep('timeout', { letter: 'K' }),
      rep('wrong', { letter: 'K' }),
      rep('instant', { letter: 'K' }),
    ]);
    expect(rows[0]).toMatchObject({ count: 4, passes: 1, timeouts: 1, wrong: 1, recalled: 1 });
  });
});

describe('isWeakRecallRow', () => {
  const row = (over: Partial<ReturnType<typeof recallCardStats>[number]>) => ({
    key: 'K:corner',
    letter: 'K' as const,
    pieceType: 'corner' as const,
    count: 4,
    recalled: 4,
    directRate: 1,
    passes: 0,
    timeouts: 0,
    wrong: 0,
    medianDirectMs: 500,
    worstMs: 700,
    ...over,
  });

  it('flags anything under the direct-rate floor', () => {
    expect(isWeakRecallRow(row({ directRate: RECALL_WEAK_RATE - 0.01 }))).toBe(true);
    expect(isWeakRecallRow(row({ directRate: RECALL_WEAK_RATE }))).toBe(false);
  });

  it('flags a single wrong association however good the rate is', () => {
    expect(isWeakRecallRow(row({ wrong: 1 }))).toBe(true);
  });

  it('does not flag a clean row that was merely slow', () => {
    expect(isWeakRecallRow(row({ medianDirectMs: 1900 }))).toBe(false);
  });
});

describe('worstRecallCards', () => {
  it('returns only weak rows, worst first, capped', () => {
    const reps = (['A', 'B', 'C', 'D'] as const).map((letter) => rep('pass', { letter }));
    reps.push(rep('instant', { letter: 'X' }));
    const worst = worstRecallCards(reps, 3);
    expect(worst).toHaveLength(3);
    expect(worst.every((r) => r.letter !== 'X')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Route parameters
// ---------------------------------------------------------------------------

describe('configFromRecallParams', () => {
  it('defaults to a set of 50 rather than endless', () => {
    expect(configFromRecallParams(new URLSearchParams('')).count).toBe(DEFAULT_SET);
    expect(configFromRecallParams(new URLSearchParams('count=25')).count).toBe(25);
  });

  it('carries the shared recognition parameters through unchanged', () => {
    const config = configFromRecallParams(new URLSearchParams('type=edge&letters=A-L&weak=1'));
    expect(config.pieceType).toBe('edge');
    expect(config.preset).toBe('a-l');
    expect(config.weakOnly).toBe(true);
  });

  it('reads the three timings, and falls back on junk', () => {
    const config = configFromRecallParams(
      new URLSearchParams('instant=700&deadline=1500&reveal=500'),
    );
    expect(config).toMatchObject({ instantMs: 700, deadlineMs: 1500, revealMs: 500 });

    const junk = configFromRecallParams(new URLSearchParams('deadline=off&instant=-3'));
    expect(junk.deadlineMs).toBe(DEFAULT_DEADLINE_MS);
    expect(junk.instantMs).toBe(DEFAULT_INSTANT_MS);
  });

  it('takes supplied defaults over the built-in ones', () => {
    const config = configFromRecallParams(new URLSearchParams(''), { instantMs: 800 });
    expect(config.instantMs).toBe(800);
  });
});

describe('hasRecallParams', () => {
  it('is false for a bare route and true for any drill parameter', () => {
    expect(hasRecallParams(new URLSearchParams(''))).toBe(false);
    expect(hasRecallParams(new URLSearchParams('letters=NQSW'))).toBe(true);
    expect(hasRecallParams(new URLSearchParams('deadline=1500'))).toBe(true);
    expect(hasRecallParams(new URLSearchParams('start'))).toBe(true);
  });
});

describe('recallSubtitle', () => {
  it('names the deadline, since it is the rule of the drill', () => {
    const config = configFromRecallParams(new URLSearchParams('type=mixed'));
    const line = recallSubtitle(config, 48);
    expect(line).toContain('corners + edges');
    expect(line).toContain('deadline 2s');
    expect(line).toContain('set of 50');
    expect(line).toContain('48 in pool');
  });
});
