import { describe, expect, it } from 'vitest';
import type { SetAttemptStat } from './summary';
import { countUnder, runningMedianMs, summarizeSet } from './summary';

function attempt(
  seconds: number,
  perfectRecall = true,
  recallAccuracy = perfectRecall ? 1 : 0.9,
  targetCount = 18,
): SetAttemptStat {
  return { totalMemoTimeMs: seconds * 1000, perfectRecall, recallAccuracy, targetCount };
}

describe('summarizeSet', () => {
  it('summarises an empty set to zeros rather than NaN', () => {
    const s = summarizeSet([]);
    expect(s.count).toBe(0);
    expect(s.medianMemoMs).toBe(0);
    expect(s.meanMemoMs).toBe(0);
    expect(s.perfectRate).toBe(0);
    expect(Object.values(s).every((v) => Number.isFinite(v))).toBe(true);
  });

  it('takes the middle value of an odd set', () => {
    const s = summarizeSet([attempt(40), attempt(28), attempt(32)]);
    expect(s.medianMemoMs).toBe(32_000);
    expect(s.count).toBe(3);
  });

  it('averages the two middle values of an even set', () => {
    const s = summarizeSet([attempt(28), attempt(30), attempt(34), attempt(40)]);
    expect(s.medianMemoMs).toBe(32_000);
  });

  it('keeps the median honest when one attempt blows up', () => {
    const normal = [attempt(30), attempt(31), attempt(29), attempt(32), attempt(30)];
    const withDisaster = [...normal.slice(0, 4), attempt(180)];
    // sorted: 29, 30, 31, 32, 180 — the outlier only moves the middle one place
    expect(summarizeSet(withDisaster).medianMemoMs).toBe(31_000);
    // …while the mean is dragged 30 seconds off.
    expect(summarizeSet(withDisaster).meanMemoMs).toBeGreaterThan(
      summarizeSet(normal).meanMemoMs + 25_000,
    );
  });

  it('reports best and worst', () => {
    const s = summarizeSet([attempt(40), attempt(28), attempt(32)]);
    expect(s.bestMemoMs).toBe(28_000);
    expect(s.worstMemoMs).toBe(40_000);
  });

  it('counts perfect recalls and their rate', () => {
    const s = summarizeSet([attempt(30), attempt(31, false), attempt(29), attempt(33, false)]);
    expect(s.perfectCount).toBe(2);
    expect(s.perfectRate).toBe(0.5);
  });

  it('means the per-attempt recall accuracies', () => {
    const s = summarizeSet([attempt(30, true, 1), attempt(31, false, 0.5)]);
    expect(s.meanAccuracy).toBeCloseTo(0.75, 10);
  });

  it('counts sub-30 and sub-35 inclusively, on time alone', () => {
    const s = summarizeSet([
      attempt(29),
      attempt(30), // exactly 30 counts as sub-30
      attempt(30.1, false), // a miss still counts for the time buckets
      attempt(35),
      attempt(35.1),
    ]);
    expect(s.sub30Count).toBe(2);
    expect(s.sub35Count).toBe(4);
  });

  it('keeps the time buckets separate from the accuracy count', () => {
    const s = summarizeSet([attempt(25, false), attempt(26, false)]);
    expect(s.sub30Count).toBe(2);
    expect(s.perfectCount).toBe(0);
  });

  it('averages the target counts', () => {
    const s = summarizeSet([attempt(30, true, 1, 16), attempt(30, true, 1, 20)]);
    expect(s.meanTargetCount).toBe(18);
  });
});

describe('countUnder', () => {
  it('is inclusive of the boundary', () => {
    expect(countUnder([attempt(30)], 30)).toBe(1);
    expect(countUnder([attempt(30.001)], 30)).toBe(0);
  });
});

describe('runningMedianMs', () => {
  it('is null before the first attempt', () => {
    expect(runningMedianMs([])).toBeNull();
  });

  it('tracks the median as attempts accumulate', () => {
    const all = [attempt(40), attempt(28), attempt(32)];
    expect(runningMedianMs(all.slice(0, 1))).toBe(40_000);
    expect(runningMedianMs(all.slice(0, 2))).toBe(34_000);
    expect(runningMedianMs(all)).toBe(32_000);
  });
});
