/**
 * Random-move scrambles.
 *
 * These are WCA-style *random move* scrambles (not random-state), which is what
 * a memo trainer wants: cheap to generate, and uniform enough for practice.
 * The two standard redundancy filters are applied:
 *
 *   - never two consecutive moves on the same face (R R' etc.),
 *   - never three consecutive moves on the same axis (R L R is redundant with
 *     a shorter sequence).
 */

import type { CubeState, Face, Move, RNG } from './types';
import { applyMoves, solvedCube } from './CubeState';

/** The six turnable faces. */
const FACES: readonly Face[] = ['U', 'D', 'L', 'R', 'F', 'B'];

/** Axis of each face: U/D = 0, L/R = 1, F/B = 2. */
const AXIS: Readonly<Record<Face, number>> = { U: 0, D: 0, L: 1, R: 1, F: 2, B: 2 };

const SUFFIXES = ['', "'", '2'] as const;

/**
 * A small, fast, seedable PRNG (mulberry32). Deterministic across platforms,
 * which is what the property tests rely on.
 */
export function mulberry32(seed: number): RNG {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generate a scramble as an array of moves. */
export function randomScrambleMoves(length = 20, rng: RNG = Math.random): Move[] {
  if (length < 0 || !Number.isFinite(length)) {
    throw new Error(`Invalid scramble length: ${length}`);
  }
  const moves: Move[] = [];
  const faces: Face[] = [];

  for (let i = 0; i < length; i++) {
    const prev = faces[faces.length - 1];
    const prev2 = faces[faces.length - 2];
    const sameAxisPair =
      prev !== undefined && prev2 !== undefined && AXIS[prev] === AXIS[prev2];

    const allowed = FACES.filter((f) => {
      if (prev !== undefined && f === prev) return false;
      if (sameAxisPair && AXIS[f] === AXIS[prev]) return false;
      return true;
    });

    const face = allowed[Math.floor(rng() * allowed.length)];
    const suffix = SUFFIXES[Math.floor(rng() * SUFFIXES.length)];
    faces.push(face);
    moves.push((face + suffix) as Move);
  }

  return moves;
}

/** Generate a scramble as a standard-notation string, e.g. `"R U2 F' D ..."`. */
export function randomScramble(length = 20, rng: RNG = Math.random): string {
  return randomScrambleMoves(length, rng).join(' ');
}

/** Apply a scramble string to a solved cube. */
export function scrambleToState(scramble: string): CubeState {
  return applyMoves(solvedCube(), scramble);
}
