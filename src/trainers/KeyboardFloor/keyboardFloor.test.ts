import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../cube';
import type { SpeffzLetter } from '../../cube';
import type { FloorRep } from './keyboardFloor';
import {
  DEFAULT_FLOOR_CONFIG,
  FLOOR_LETTERS,
  GAP_MAX_MS,
  GAP_MIN_MS,
  calibrationFrom,
  configFromFloorParams,
  floorLetterStats,
  floorSubtitle,
  gapMs,
  hasFloorParams,
  nextLetter,
  summarizeFloor,
} from './keyboardFloor';

function rep(letter: string, latencyMs: number, correct = true): FloorRep {
  return { letter: letter as SpeffzLetter, latencyMs, correct };
}

describe('config', () => {
  it('defaults to a hundred cards', () => {
    expect(DEFAULT_FLOOR_CONFIG.count).toBe(100);
    expect(configFromFloorParams(new URLSearchParams(''))).toEqual({ count: 100 });
  });

  it('reads ?count', () => {
    expect(configFromFloorParams(new URLSearchParams('count=50'))).toEqual({ count: 50 });
    expect(configFromFloorParams(new URLSearchParams('count=nonsense'))).toEqual({ count: 100 });
  });

  it('knows when the URL is asking to drill', () => {
    expect(hasFloorParams(new URLSearchParams(''))).toBe(false);
    expect(hasFloorParams(new URLSearchParams('start'))).toBe(true);
    expect(hasFloorParams(new URLSearchParams('count=30'))).toBe(true);
  });

  it('names the setup', () => {
    expect(floorSubtitle({ count: 100 })).toContain('100 cards');
  });
});

describe('cards', () => {
  it('draws from the Speffz keys, not the whole alphabet', () => {
    expect(FLOOR_LETTERS).toHaveLength(24);
    expect(FLOOR_LETTERS).not.toContain('Y');
  });

  it('never repeats the letter already on screen', () => {
    const rng = mulberry32(7);
    let previous: SpeffzLetter | null = null;
    for (let i = 0; i < 200; i++) {
      const next = nextLetter(previous, rng);
      expect(next).not.toBe(previous);
      expect(FLOOR_LETTERS).toContain(next);
      previous = next;
    }
  });

  it('jitters the gap between cards', () => {
    const rng = mulberry32(3);
    const seen = new Set<number>();
    for (let i = 0; i < 100; i++) {
      const ms = gapMs(rng);
      expect(ms).toBeGreaterThanOrEqual(GAP_MIN_MS);
      expect(ms).toBeLessThanOrEqual(GAP_MAX_MS);
      seen.add(ms);
    }
    expect(seen.size).toBeGreaterThan(10); // not a metronome
  });
});

describe('summarizeFloor', () => {
  it('takes the median of the CORRECT reps only', () => {
    const summary = summarizeFloor([
      rep('A', 300),
      rep('B', 320),
      rep('C', 340),
      rep('D', 900, false), // a fumble, not a slow hit
    ]);
    expect(summary.medianMs).toBe(320);
    expect(summary.correct).toBe(3);
    expect(summary.errors).toBe(1);
    expect(summary.accuracy).toBeCloseTo(0.75);
    expect(summary.bestMs).toBe(300);
  });

  it('gives zeroes rather than NaN for an empty set', () => {
    const summary = summarizeFloor([]);
    expect(summary.medianMs).toBe(0);
    expect(summary.meanMs).toBe(0);
    expect(summary.accuracy).toBe(1);
  });
});

describe('calibrationFrom', () => {
  const set = (n: number, ms: number) =>
    summarizeFloor(Array.from({ length: n }, () => rep('A', ms)));

  it('saves a plausible median from enough reps', () => {
    const c = calibrationFrom(set(40, 330));
    expect(c.status).toBe('ok');
    expect(c.ms).toBe(330);
    expect(c.reason).toContain('Saved');
  });

  it('refuses a short set', () => {
    const c = calibrationFrom(set(12, 330));
    expect(c.status).toBe('too-few');
    expect(c.reason).toContain('12 of 30');
  });

  it('refuses a median that cannot be a keyboard floor', () => {
    expect(calibrationFrom(set(40, 40)).status).toBe('implausible');
    expect(calibrationFrom(set(40, 1800)).status).toBe('implausible');
  });
});

describe('floorLetterStats', () => {
  it('ranks the slowest reaches first and counts fumbles', () => {
    const stats = floorLetterStats([
      rep('A', 300),
      rep('A', 400),
      rep('K', 600),
      rep('K', 700, false),
    ]);
    expect(stats[0].letter).toBe('K');
    expect(stats[0].errors).toBe(1);
    expect(stats[0].meanMs).toBe(600); // the fumble is not averaged in
    expect(stats[1]).toMatchObject({ letter: 'A', meanMs: 350, errors: 0 });
  });
});
