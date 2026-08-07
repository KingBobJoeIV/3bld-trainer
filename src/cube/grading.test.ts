import { describe, expect, it } from 'vitest';
import { gradeSequence, parseLetterInput } from './grading';
import type { SpeffzLetter } from './types';

const seq = (s: string) => s.split('') as SpeffzLetter[];

describe('gradeSequence', () => {
  it('scores a perfect answer', () => {
    const r = gradeSequence(seq('KRBTNF'), seq('KRBTNF'));
    expect(r.accuracy).toBe(1);
    expect(r.correctCount).toBe(6);
    expect(r.errors).toEqual([]);
    expect(r.perfect).toBe(true);
  });

  it('scores two empty sequences as perfect', () => {
    const r = gradeSequence([], []);
    expect(r.accuracy).toBe(1);
    expect(r.perfect).toBe(true);
  });

  it('scores a non-empty answer to an empty expectation as zero', () => {
    const r = gradeSequence([], seq('AB'));
    expect(r.accuracy).toBe(0);
    expect(r.errors).toEqual([
      { type: 'extra', index: 0, got: 'A' },
      { type: 'extra', index: 0, got: 'B' },
    ]);
  });

  it('detects one wrong letter', () => {
    const r = gradeSequence(seq('KRBT'), seq('KRXT'));
    expect(r.correctCount).toBe(3);
    expect(r.accuracy).toBeCloseTo(3 / 4);
    expect(r.errors).toEqual([{ type: 'wrong', index: 2, expected: 'B', got: 'X' }]);
    expect(r.perfect).toBe(false);
  });

  it('detects a missing letter', () => {
    const r = gradeSequence(seq('KRBT'), seq('KRT'));
    expect(r.correctCount).toBe(3);
    expect(r.errors).toEqual([{ type: 'missing', index: 2, expected: 'B' }]);
  });

  it('detects a missing letter at the end', () => {
    const r = gradeSequence(seq('KRBT'), seq('KRB'));
    expect(r.correctCount).toBe(3);
    expect(r.errors).toEqual([{ type: 'missing', index: 3, expected: 'T' }]);
  });

  it('detects an extra letter', () => {
    const r = gradeSequence(seq('KRBT'), seq('KRXBT'));
    expect(r.correctCount).toBe(4);
    expect(r.accuracy).toBe(1);
    expect(r.errors).toEqual([{ type: 'extra', index: 2, got: 'X' }]);
    expect(r.perfect).toBe(false);
  });

  it('detects an extra letter at the end', () => {
    const r = gradeSequence(seq('KRBT'), seq('KRBTX'));
    expect(r.correctCount).toBe(4);
    expect(r.errors).toEqual([{ type: 'extra', index: 4, got: 'X' }]);
    expect(r.perfect).toBe(false);
  });

  it('detects an adjacent swap', () => {
    const r = gradeSequence(seq('KRBT'), seq('KRTB'));
    expect(r.errors).toEqual([{ type: 'swapped', index: 2, expected: 'B', got: 'T' }]);
    expect(r.correctCount).toBe(2);
    expect(r.accuracy).toBeCloseTo(2 / 4);
  });

  it('detects a swap at the very start', () => {
    const r = gradeSequence(seq('AB'), seq('BA'));
    expect(r.errors).toEqual([{ type: 'swapped', index: 0, expected: 'A', got: 'B' }]);
  });

  it('handles several independent mistakes', () => {
    //           expected: A B C D E F
    //           answer:   A X C E D F   (wrong at 1, swap at 3/4)
    const r = gradeSequence(seq('ABCDEF'), seq('AXCEDF'));
    expect(r.errors).toEqual([
      { type: 'wrong', index: 1, expected: 'B', got: 'X' },
      { type: 'swapped', index: 3, expected: 'D', got: 'E' },
    ]);
    expect(r.correctCount).toBe(3);
  });

  it('scores a completely blank answer as zero', () => {
    const r = gradeSequence(seq('KRBT'), []);
    expect(r.accuracy).toBe(0);
    expect(r.errors).toHaveLength(4);
    expect(r.errors.every((e) => e.type === 'missing')).toBe(true);
  });
});

describe('parseLetterInput', () => {
  it('uppercases and strips separators', () => {
    expect(parseLetterInput('kr bt, nf')).toEqual(seq('KRBTNF'));
  });

  it('ignores characters outside A-X', () => {
    expect(parseLetterInput('K1R!B\nT-y-z')).toEqual(seq('KRBT'));
  });

  it('returns an empty array for empty or junk input', () => {
    expect(parseLetterInput('')).toEqual([]);
    expect(parseLetterInput('   ,,, 123 yz ')).toEqual([]);
  });

  it('round-trips a memo string', () => {
    expect(parseLetterInput('KR BT NF DG').join('')).toBe('KRBTNFDG');
  });
});
