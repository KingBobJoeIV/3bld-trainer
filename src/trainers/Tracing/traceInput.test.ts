import { describe, expect, it } from 'vitest';
import type { SpeffzLetter } from '../../cube';
import type { TargetSample, TypedSequence } from './traceInput';
import {
  aggregateTargets,
  appendLetter,
  backspace,
  perTargetMs,
  samplesOf,
  sequenceText,
  slowestTargets,
  startSequence,
  summarizeTraceSession,
  targetsPerSec,
} from './traceInput';

/** Type a script of `[letter, atMs]` steps; `null` means backspace. */
function type(startMs: number, steps: ([SpeffzLetter, number] | null)[]): TypedSequence {
  let seq = startSequence(startMs);
  for (const step of steps) {
    seq = step === null ? backspace(seq) : appendLetter(seq, step[0], step[1]);
  }
  return seq;
}

describe('typing targets', () => {
  it('starts empty', () => {
    const seq = startSequence(1000);
    expect(seq.letters).toEqual([]);
    expect(perTargetMs(seq)).toEqual([]);
    expect(sequenceText(seq)).toBe('');
  });

  it('times the first target from the start of the section', () => {
    const seq = type(1000, [['K', 1800]]);
    expect(perTargetMs(seq)).toEqual([800]);
  });

  it('times each later target from the one before it', () => {
    const seq = type(1000, [
      ['K', 1800],
      ['R', 2500],
      ['B', 4000],
    ]);
    expect(sequenceText(seq)).toBe('KRB');
    expect(perTargetMs(seq)).toEqual([800, 700, 1500]);
  });

  it('never mutates the sequence it was handed', () => {
    const first = startSequence(0);
    const second = appendLetter(first, 'K', 500);
    expect(first.letters).toEqual([]);
    expect(second.letters).toEqual(['K']);
  });
});

describe('backspace', () => {
  it('removes the last target', () => {
    const seq = type(0, [
      ['K', 1000],
      ['R', 2000],
      null,
    ]);
    expect(sequenceText(seq)).toBe('K');
  });

  it('charges the wasted time to the corrected entry', () => {
    // K at 1.0s, wrong B at 2.0s, backspace, then the right R at 3.0s.
    const seq = type(0, [
      ['K', 1000],
      ['B', 2000],
      null,
      ['R', 3000],
    ]);
    expect(sequenceText(seq)).toBe('KR');
    // R honestly cost two seconds: the one spent on B plus the correction.
    expect(perTargetMs(seq)).toEqual([1000, 2000]);
  });

  it('re-times against the section start when the very first letter is redone', () => {
    const seq = type(0, [
      ['B', 1000],
      null,
      ['K', 2500],
    ]);
    expect(perTargetMs(seq)).toEqual([2500]);
  });

  it('handles several corrections in a row', () => {
    const seq = type(0, [
      ['K', 1000],
      ['B', 2000],
      ['T', 3000],
      null,
      null,
      ['R', 5000],
    ]);
    expect(sequenceText(seq)).toBe('KR');
    expect(perTargetMs(seq)).toEqual([1000, 4000]);
  });

  it('is a no-op on an empty sequence', () => {
    const seq = backspace(startSequence(100));
    expect(seq.letters).toEqual([]);
    expect(seq.startMs).toBe(100);
    expect(perTargetMs(seq)).toEqual([]);
  });

  it('keeps letters and times the same length whatever happens', () => {
    const seq = type(0, [
      ['K', 1000],
      null,
      null,
      ['R', 2000],
      ['B', 2500],
      null,
    ]);
    expect(seq.letters).toHaveLength(seq.times.length);
    expect(perTargetMs(seq)).toHaveLength(seq.letters.length);
  });
});

describe('samplesOf', () => {
  it('pairs every letter with its own time and piece type', () => {
    const seq = type(0, [
      ['K', 1000],
      ['R', 1400],
    ]);
    expect(samplesOf(seq, 'corner')).toEqual([
      { letter: 'K', pieceType: 'corner', ms: 1000 },
      { letter: 'R', pieceType: 'corner', ms: 400 },
    ]);
  });
});

describe('aggregateTargets', () => {
  const samples: TargetSample[] = [
    { letter: 'K', pieceType: 'corner', ms: 1000 },
    { letter: 'K', pieceType: 'corner', ms: 2000 },
    { letter: 'R', pieceType: 'corner', ms: 400 },
    { letter: 'K', pieceType: 'edge', ms: 300 },
  ];

  it('keeps corner and edge letters in separate buckets', () => {
    const out = aggregateTargets(samples);
    const cornerK = out.find((t) => t.letter === 'K' && t.pieceType === 'corner');
    const edgeK = out.find((t) => t.letter === 'K' && t.pieceType === 'edge');
    expect(cornerK?.count).toBe(2);
    expect(cornerK?.meanMs).toBe(1500);
    expect(cornerK?.maxMs).toBe(2000);
    expect(edgeK?.count).toBe(1);
    expect(edgeK?.meanMs).toBe(300);
  });

  it('sorts slowest first', () => {
    expect(aggregateTargets(samples).map((t) => `${t.pieceType}:${t.letter}`)).toEqual([
      'corner:K',
      'corner:R',
      'edge:K',
    ]);
  });

  it('summarises nothing to nothing', () => {
    expect(aggregateTargets([])).toEqual([]);
    expect(slowestTargets([], 5)).toEqual([]);
  });

  it('caps the slowest list at n', () => {
    expect(slowestTargets(samples, 2)).toHaveLength(2);
    expect(slowestTargets(samples, 2)[0].letter).toBe('K');
  });
});

describe('targetsPerSec', () => {
  it('divides targets by seconds', () => {
    expect(targetsPerSec(20, 10_000)).toBe(2);
  });

  it('refuses to divide by an impossible round', () => {
    expect(targetsPerSec(20, 0)).toBe(0);
    expect(targetsPerSec(0, 10_000)).toBe(0);
    expect(targetsPerSec(20, -5)).toBe(0);
  });
});

describe('summarizeTraceSession', () => {
  const rounds = [
    { correct: true, accuracy: 1, targetCount: 20, totalTimeMs: 10_000 },
    { correct: false, accuracy: 0.8, targetCount: 20, totalTimeMs: 20_000 },
  ];

  it('summarises an empty session to zeros', () => {
    const s = summarizeTraceSession([]);
    expect(s).toEqual({
      rounds: 0,
      perfect: 0,
      accuracy: 0,
      meanTimeMs: 0,
      meanTargetsPerSec: 0,
      totalTargets: 0,
    });
  });

  it('counts rounds, perfect rounds and total targets', () => {
    const s = summarizeTraceSession(rounds);
    expect(s.rounds).toBe(2);
    expect(s.perfect).toBe(1);
    expect(s.totalTargets).toBe(40);
  });

  it('means the per-round accuracies and times', () => {
    const s = summarizeTraceSession(rounds);
    expect(s.accuracy).toBeCloseTo(0.9, 10);
    expect(s.meanTimeMs).toBe(15_000);
  });

  it('means the per-round rates rather than the overall ratio', () => {
    // 2.0/s and 1.0/s average to 1.5/s; the pooled ratio would be 40/30 = 1.33/s.
    expect(summarizeTraceSession(rounds).meanTargetsPerSec).toBeCloseTo(1.5, 10);
  });

  it('ignores rounds that cannot have a rate', () => {
    const withSolved = [
      ...rounds,
      { correct: true, accuracy: 1, targetCount: 0, totalTimeMs: 3_000 },
    ];
    expect(summarizeTraceSession(withSolved).meanTargetsPerSec).toBeCloseTo(1.5, 10);
    expect(summarizeTraceSession(withSolved).rounds).toBe(3);
  });
});
