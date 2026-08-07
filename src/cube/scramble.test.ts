import { describe, expect, it } from 'vitest';
import { isSolved, parseMoves } from './CubeState';
import {
  mulberry32,
  randomScramble,
  randomScrambleMoves,
  scrambleToState,
} from './scramble';
import type { Face } from './types';

const AXIS: Record<string, number> = { U: 0, D: 0, L: 1, R: 1, F: 2, B: 2 };

describe('randomScramble', () => {
  it('produces the requested number of moves', () => {
    const rng = mulberry32(1);
    for (const n of [0, 1, 5, 20, 40]) {
      expect(randomScrambleMoves(n, rng)).toHaveLength(n);
    }
  });

  it('produces only legal notation', () => {
    const rng = mulberry32(2);
    for (let i = 0; i < 100; i++) {
      const scramble = randomScramble(20, rng);
      expect(() => parseMoves(scramble)).not.toThrow();
      expect(parseMoves(scramble)).toHaveLength(20);
    }
  });

  it('never repeats a face and never uses three consecutive moves on one axis', () => {
    const rng = mulberry32(3);
    for (let i = 0; i < 300; i++) {
      const moves = randomScrambleMoves(25, rng);
      const faces = moves.map((m) => m[0] as Face);
      for (let j = 1; j < faces.length; j++) {
        expect(faces[j], `${moves.join(' ')} repeats a face at ${j}`).not.toBe(faces[j - 1]);
      }
      for (let j = 2; j < faces.length; j++) {
        const sameAxis =
          AXIS[faces[j]] === AXIS[faces[j - 1]] && AXIS[faces[j]] === AXIS[faces[j - 2]];
        expect(sameAxis, `${moves.join(' ')} has three on one axis at ${j}`).toBe(false);
      }
    }
  });

  it('is deterministic for a given seed and varies between seeds', () => {
    expect(randomScramble(20, mulberry32(42))).toBe(randomScramble(20, mulberry32(42)));
    expect(randomScramble(20, mulberry32(42))).not.toBe(randomScramble(20, mulberry32(43)));
  });

  it('uses all six faces and all three suffixes over enough samples', () => {
    const rng = mulberry32(7);
    const moves = randomScrambleMoves(600, rng);
    expect(new Set(moves.map((m) => m[0]))).toEqual(new Set(['U', 'D', 'L', 'R', 'F', 'B']));
    expect(new Set(moves.map((m) => m.slice(1)))).toEqual(new Set(['', "'", '2']));
  });

  it('rejects a nonsensical length', () => {
    expect(() => randomScrambleMoves(-1)).toThrow();
    expect(() => randomScrambleMoves(Number.NaN)).toThrow();
  });
});

describe('scrambleToState', () => {
  it('scrambles the cube', () => {
    const rng = mulberry32(11);
    for (let i = 0; i < 50; i++) {
      expect(isSolved(scrambleToState(randomScramble(20, rng)))).toBe(false);
    }
  });

  it('returns a solved cube for the empty scramble', () => {
    expect(isSolved(scrambleToState(''))).toBe(true);
  });
});
