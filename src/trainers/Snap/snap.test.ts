import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../cube';
import {
  ARM_MAX_MS,
  ARM_MIN_MS,
  AUTO_GATE_MAX_MS,
  AUTO_GATE_MIN_MS,
  DEFAULT_DEADLINE_MS,
  FEEDBACK_MS,
  FEEDBACK_WRONG_MS,
  armDelayMs,
  autoGateDelayMs,
  configFromSnapParams,
  feedbackMs,
  hasSnapParams,
  isWeakSnapRow,
  outcomeLabel,
  outcomeTone,
  snapCardStats,
  snapOutcome,
  snapSubtitle,
  storedOutcome,
  summarizeSnap,
  worstSnapCards,
} from './snap';
import type { SnapConfig, SnapRep } from './snap';

function rep(partial: Partial<SnapRep> & Pick<SnapRep, 'outcome'>): SnapRep {
  const correct = partial.outcome === 'snap' || partial.outcome === 'hesitant';
  return {
    letter: 'A',
    pieceType: 'corner',
    latencyMs: 400,
    correct,
    input: 'key',
    ...partial,
  };
}

describe('snapOutcome', () => {
  it('is a snap only when correct AND inside the threshold', () => {
    expect(snapOutcome({ correct: true, latencyMs: 400, snapMs: 500 })).toBe('snap');
    expect(snapOutcome({ correct: true, latencyMs: 500, snapMs: 500 })).toBe('snap');
    expect(snapOutcome({ correct: true, latencyMs: 501, snapMs: 500 })).toBe('hesitant');
  });

  it('grades a wrong answer as a miss however fast it was', () => {
    expect(snapOutcome({ correct: false, latencyMs: 120, snapMs: 500 })).toBe('miss');
  });

  it('lets a timeout outrank everything', () => {
    expect(snapOutcome({ correct: true, latencyMs: 100, snapMs: 500, timedOut: true })).toBe(
      'timeout',
    );
  });

  it('gives only a snap the good tone — "correct but slow" is not a pass', () => {
    expect(outcomeTone('snap')).toBe('tone-good');
    expect(outcomeTone('hesitant')).toBe('tone-warn');
    expect(outcomeTone('miss')).toBe('tone-bad');
    expect(outcomeTone('timeout')).toBe('tone-bad');
    expect(outcomeLabel('hesitant')).toBe('too slow');
  });
});

describe('storedOutcome', () => {
  it('writes each verdict under the shared recognition name', () => {
    expect(storedOutcome('snap')).toBe('instant');
    expect(storedOutcome('hesitant')).toBe('direct');
    expect(storedOutcome('miss')).toBe('wrong');
    expect(storedOutcome('timeout')).toBe('timeout');
  });

  it('keeps snap and hesitant apart — the distinction `correct` loses', () => {
    // Both are correct answers; only the outcome says which one you knew.
    expect(storedOutcome('snap')).not.toBe(storedOutcome('hesitant'));
  });

  it('never invents an outcome the no-derivation drill owns', () => {
    const stored = (['snap', 'hesitant', 'miss', 'timeout'] as const).map(storedOutcome);
    expect(stored).not.toContain('pass');
  });
});

describe('timings', () => {
  it('keeps the blank-to-sticker jitter inside its bounds', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 200; i++) {
      const delay = armDelayMs(rng);
      expect(delay).toBeGreaterThanOrEqual(ARM_MIN_MS);
      expect(delay).toBeLessThanOrEqual(ARM_MAX_MS);
    }
  });

  it('actually varies the delay — a fixed one would be a metronome', () => {
    const rng = mulberry32(11);
    const seen = new Set(Array.from({ length: 40 }, () => armDelayMs(rng)));
    expect(seen.size).toBeGreaterThan(20);
  });

  it('keeps the auto gate inside its bounds', () => {
    const rng = mulberry32(3);
    for (let i = 0; i < 100; i++) {
      const delay = autoGateDelayMs(rng);
      expect(delay).toBeGreaterThanOrEqual(AUTO_GATE_MIN_MS);
      expect(delay).toBeLessThanOrEqual(AUTO_GATE_MAX_MS);
    }
  });

  it('holds a wrong answer on screen for longer than a right one', () => {
    expect(feedbackMs('snap')).toBe(FEEDBACK_MS);
    expect(feedbackMs('hesitant')).toBe(FEEDBACK_MS);
    expect(feedbackMs('miss')).toBe(FEEDBACK_WRONG_MS);
    expect(feedbackMs('timeout')).toBe(FEEDBACK_WRONG_MS);
    expect(FEEDBACK_WRONG_MS).toBeGreaterThan(FEEDBACK_MS);
  });
});

describe('summarizeSnap', () => {
  const reps: SnapRep[] = [
    rep({ outcome: 'snap', latencyMs: 300 }),
    rep({ outcome: 'snap', latencyMs: 500 }),
    rep({ outcome: 'hesitant', latencyMs: 900 }),
    rep({ outcome: 'miss', latencyMs: 700, answerLetter: 'B' }),
    rep({ outcome: 'timeout', latencyMs: 1500 }),
  ];

  it('counts each outcome and leads with the snap rate', () => {
    const summary = summarizeSnap(reps);
    expect(summary.count).toBe(5);
    expect(summary.snaps).toBe(2);
    expect(summary.hesitant).toBe(1);
    expect(summary.misses).toBe(1);
    expect(summary.timeouts).toBe(1);
    expect(summary.snapRate).toBeCloseTo(0.4);
  });

  it('separates "eventually correct" from "snapped"', () => {
    // 3 of 5 were correct; only 2 of those were recognition.
    expect(summarizeSnap(reps).accuracy).toBeCloseTo(0.6);
  });

  it('leaves timeouts out of the latency figures', () => {
    // Median over 300/500/900/700, not over the 1500 the deadline invented.
    expect(summarizeSnap(reps).medianMs).toBe(600);
    expect(summarizeSnap(reps).bestMs).toBe(300);
    // ...and the snap median is the two snaps alone.
    expect(summarizeSnap(reps).medianSnapMs).toBe(400);
  });

  it('is safe on an empty session', () => {
    const summary = summarizeSnap([]);
    expect(summary.count).toBe(0);
    expect(summary.snapRate).toBe(0);
    expect(summary.accuracy).toBe(1);
    expect(summary.medianMs).toBe(0);
    expect(summary.bestMs).toBe(0);
  });
});

describe('snapCardStats', () => {
  const reps: SnapRep[] = [
    rep({ letter: 'A', outcome: 'snap', latencyMs: 300 }),
    rep({ letter: 'A', outcome: 'snap', latencyMs: 400 }),
    rep({ letter: 'N', outcome: 'hesitant', latencyMs: 1100 }),
    rep({ letter: 'N', outcome: 'miss', latencyMs: 800, answerLetter: 'M' }),
    rep({ letter: 'K', pieceType: 'edge', outcome: 'snap', latencyMs: 350 }),
    rep({ letter: 'K', pieceType: 'corner', outcome: 'miss', latencyMs: 600 }),
  ];

  it('keeps corner K and edge K apart', () => {
    const rows = snapCardStats(reps);
    expect(rows.map((r) => r.key)).toContain('K:corner');
    expect(rows.map((r) => r.key)).toContain('K:edge');
  });

  it('sorts the least-snapped stickers to the top', () => {
    const rates = snapCardStats(reps).map((r) => r.snapRate);
    expect(rates[0]).toBe(0);
    expect(rates[rates.length - 1]).toBe(1);
    expect([...rates].sort((a, b) => a - b)).toEqual(rates);
  });

  it('scores a sticker on its snap rate, not on eventual correctness', () => {
    const n = snapCardStats(reps).find((r) => r.key === 'N:corner')!;
    expect(n.count).toBe(2);
    expect(n.snaps).toBe(0);
    expect(n.snapRate).toBe(0);
    expect(n.accuracy).toBe(0.5); // one hesitant answer was still correct
    expect(isWeakSnapRow(n)).toBe(true);
  });

  it('leaves a clean, fast sticker alone', () => {
    const a = snapCardStats(reps).find((r) => r.key === 'A:corner')!;
    expect(a.snapRate).toBe(1);
    expect(isWeakSnapRow(a)).toBe(false);
    expect(worstSnapCards(reps).map((r) => r.letter)).not.toContain('A');
  });

  it('flags a sticker that was snapped but also missed', () => {
    const row = snapCardStats([
      rep({ letter: 'Q', outcome: 'snap', latencyMs: 200 }),
      rep({ letter: 'Q', outcome: 'snap', latencyMs: 250 }),
      rep({ letter: 'Q', outcome: 'miss', latencyMs: 300 }),
    ])[0];
    expect(row.snapRate).toBeCloseTo(2 / 3);
    expect(isWeakSnapRow(row)).toBe(true);
  });

  it('does not let a timeout invent a latency for its sticker', () => {
    const row = snapCardStats([
      rep({ letter: 'Z' as never, outcome: 'timeout', latencyMs: 1500 }),
    ])[0];
    expect(row.medianMs).toBe(0);
    expect(row.worstMs).toBe(0);
  });
});

describe('route parameters', () => {
  const params = (query: string) => new URLSearchParams(query);

  it('defaults to the supplied snap threshold and the standard deadline', () => {
    const config = configFromSnapParams(params(''), { snapMs: 700 });
    expect(config.snapMs).toBe(700);
    expect(config.deadlineMs).toBe(DEFAULT_DEADLINE_MS);
    expect(config.gate).toBe('space');
    expect(config.input).toBe('key');
  });

  it('reads the snap drill parameters', () => {
    const config = configFromSnapParams(params('snap=400&deadline=1200&gate=auto&input=voice'));
    expect(config.snapMs).toBe(400);
    expect(config.deadlineMs).toBe(1200);
    expect(config.gate).toBe('auto');
    expect(config.input).toBe('voice');
  });

  it('turns the deadline off on request', () => {
    expect(configFromSnapParams(params('deadline=off')).deadlineMs).toBeNull();
    expect(configFromSnapParams(params('deadline=none')).deadlineMs).toBeNull();
    expect(configFromSnapParams(params('deadline=0')).deadlineMs).toBeNull();
  });

  it('ignores junk rather than producing a nonsense session', () => {
    const config = configFromSnapParams(params('snap=abc&deadline=abc&gate=sideways&input=morse'), {
      snapMs: 500,
    });
    expect(config.snapMs).toBe(500);
    expect(config.deadlineMs).toBe(DEFAULT_DEADLINE_MS);
    expect(config.gate).toBe('space');
    expect(config.input).toBe('key');
  });

  it('still honours the shared recognition contract, so weak deep links work', () => {
    const config = configFromSnapParams(params('type=edge&letters=NQSW&weak=1&count=20'));
    expect(config.pieceType).toBe('edge');
    expect(config.preset).toBe('custom');
    expect(config.custom).toBe('NQSW');
    expect(config.weakOnly).toBe(true);
    expect(config.count).toBe(20);
  });

  it('treats any of those parameters as "start drilling now"', () => {
    expect(hasSnapParams(params(''))).toBe(false);
    expect(hasSnapParams(params('type=edge'))).toBe(true);
    expect(hasSnapParams(params('input=voice'))).toBe(true);
    expect(hasSnapParams(params('deadline=off'))).toBe(true);
  });
});

describe('snapSubtitle', () => {
  const base: SnapConfig = {
    ...configFromSnapParams(new URLSearchParams('')),
  };

  it('spells out the thresholds the session is being judged on', () => {
    const line = snapSubtitle({ ...base, snapMs: 500, deadlineMs: 1500 }, 24);
    expect(line).toContain('corners');
    expect(line).toContain('snap ≤ 0.5s');
    expect(line).toContain('deadline 1.5s');
    expect(line).toContain('keyboard');
    expect(line).toContain('space gate');
    expect(line).toContain('24 in pool');
  });

  it('says so when there is no deadline', () => {
    expect(snapSubtitle({ ...base, deadlineMs: null }, 24)).toContain('no deadline');
  });

  it('names the voice and auto-gate variants', () => {
    const line = snapSubtitle({ ...base, input: 'voice', gate: 'auto' }, 12);
    expect(line).toContain('voice');
    expect(line).toContain('auto gate');
  });
});
