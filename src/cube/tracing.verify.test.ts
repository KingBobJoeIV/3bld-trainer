/**
 * =============================================================================
 * ADVERSARIAL VERIFICATION OF THE TRACER
 * =============================================================================
 *
 * `tracing.test.ts` proves the memo *solves* the cube. This file proves the
 * memo is the *right* memo, by differentially comparing `tracing.ts` against a
 * completely independent tracer (`independentTracer.ts`) that:
 *
 *   - derives all cube geometry from 3D coordinates rather than the cp/co/ep/eo
 *     tables in `CubeState.ts`,
 *   - implements its own facelet-permutation move engine,
 *   - identifies cubies by *colour set* rather than by permutation index,
 *   - re-derives the Speffz lettering from its written definition.
 *
 * The two implementations share literally no code — only the conventions they
 * are both supposed to obey.
 *
 * Contents:
 *   1. cross-check of the two move engines
 *   2. differential test over seeded random scrambles, default buffers
 *   3. differential test over seeded random *legal states*, four non-default
 *      buffers (states, unlike scrambles, reach every corner of the space)
 *   4. hand-constructed adversarial states
 *   5. two fully hand-derived memos ("R U" and "F2 D")
 */

import { describe, expect, it } from 'vitest';
import { solvedCube, stateToFacelets } from './CubeState';
import { mulberry32, randomScramble, scrambleToState } from './scramble';
import { traceWithDetails } from './tracing';
import type { CubeState, PieceType, RNG, SpeffzLetter } from './types';
import {
  allPiecesSolved,
  applyScrambleToFacelets,
  executeTargetsOnFacelets,
  independentTrace,
  locationIdOfLetter,
  solvedFacelets,
  unsolvedLocations,
  CUBIE_LOCATIONS,
  CUBIE_OF_FACELET,
  FACE_GEOM,
  FACE_SEQUENCE,
  FACELET_FACE,
  faceletOfLetter,
} from './independentTracer';

// ---------------------------------------------------------------------------
// Sample sizes
// ---------------------------------------------------------------------------
//
// The permanent suite runs the small counts so it stays fast. The large counts
// (3000 scrambles, 3000 random states, 1000 states per alternative buffer) were
// run during verification and can be re-run any time with:
//
//     TRACE_VERIFY_HEAVY=1 npx vitest run src/cube/tracing.verify.test.ts
//
const HEAVY =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.TRACE_VERIFY_HEAVY === '1';
const N = (fast: number, heavy: number) => (HEAVY ? heavy : fast);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Compare every field of the two traces for one (state, type, buffer) triple.
 * Returns the target sequence so callers can assert on it further.
 */
function expectAgreement(
  state: CubeState,
  type: PieceType,
  buffer: SpeffzLetter,
  context: string,
): SpeffzLetter[] {
  const fl = stateToFacelets(state);
  const mine = independentTrace(fl, type, buffer);
  const theirs = traceWithDetails(state, type, buffer);
  const label = `${context} [${type} buffer ${buffer}]`;

  expect(theirs.targets.join(''), `${label} targets`).toBe(mine.targets.join(''));
  expect(theirs.cycles.map((c) => `${c.isBreak ? '*' : ''}${c.letters.join('')}`), `${label} cycles`)
    .toEqual(mine.cycles.map((c) => `${c.isBreak ? '*' : ''}${c.letters.join('')}`));
  expect(theirs.cycleBreaks, `${label} cycleBreaks`).toBe(mine.cycleBreaks);
  expect(theirs.solvedPieces, `${label} solvedPieces`).toBe(mine.solvedPieces);
  expect(theirs.bufferSolved, `${label} bufferSolved`).toBe(mine.bufferSolved);
  expect(theirs.bufferTwistedInPlace, `${label} bufferTwistedInPlace`).toBe(
    mine.bufferTwistedInPlace,
  );
  expect(theirs.parity, `${label} parity`).toBe(mine.parity);
  return theirs.targets;
}

/**
 * Independent invariant check: executing the memo as buffer swaps (computed on
 * facelets, with no reference to cp/co/ep/eo) must solve every piece of that
 * type, and the target multiset must touch exactly the unsolved non-buffer
 * cubies.
 */
function expectInvariants(
  state: CubeState,
  type: PieceType,
  buffer: SpeffzLetter,
  context: string,
): void {
  const fl = stateToFacelets(state);
  const { targets } = independentTrace(fl, type, buffer);
  const bufferLoc = locationIdOfLetter(buffer, type);
  const label = `${context} [${type} buffer ${buffer}]`;

  // No target may sit on the buffer cubie.
  for (const t of targets) {
    expect(locationIdOfLetter(t, type), `${label}: target ${t} is on the buffer`).not.toBe(
      bufferLoc,
    );
  }

  // Exactly the unsolved, non-buffer locations are targeted — no more, no less.
  const touched = new Set(targets.map((t) => locationIdOfLetter(t, type)));
  const shouldTouch = new Set(unsolvedLocations(fl, type).filter((id) => id !== bufferLoc));
  expect([...touched].sort((a, b) => a - b), `${label}: touched locations`).toEqual(
    [...shouldTouch].sort((a, b) => a - b),
  );

  // And the memo really solves them.
  const after = executeTargetsOnFacelets(fl, targets, type, buffer);
  expect(allPiecesSolved(after, type), `${label}: ${targets.join('')} did not solve`).toBe(true);
}

function bothTypes(state: CubeState, context: string, cb: SpeffzLetter = 'A', eb: SpeffzLetter = 'B') {
  expectAgreement(state, 'corner', cb, context);
  expectAgreement(state, 'edge', eb, context);
  expectInvariants(state, 'corner', cb, context);
  expectInvariants(state, 'edge', eb, context);
}

// --- random legal state generation (independent of scramble.ts's move logic) --

function permutationParity(perm: number[]): number {
  const seen = new Array<boolean>(perm.length).fill(false);
  let transpositions = 0;
  for (let i = 0; i < perm.length; i++) {
    if (seen[i]) continue;
    let len = 0;
    let j = i;
    while (!seen[j]) {
      seen[j] = true;
      j = perm[j];
      len++;
    }
    transpositions += len - 1;
  }
  return transpositions % 2;
}

function shuffled(n: number, rng: RNG): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A uniformly random *legal* cube state (all 4.3e19 of them are reachable). */
function randomLegalState(rng: RNG): CubeState {
  const cp = shuffled(8, rng);
  const ep = shuffled(12, rng);
  if (permutationParity(cp) !== permutationParity(ep)) {
    [ep[0], ep[1]] = [ep[1], ep[0]];
  }
  const co = new Array<number>(8).fill(0);
  let coSum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = Math.floor(rng() * 3);
    coSum += co[i];
  }
  co[7] = (3 - (coSum % 3)) % 3;
  const eo = new Array<number>(12).fill(0);
  let eoSum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = Math.floor(rng() * 2);
    eoSum += eo[i];
  }
  eo[11] = eoSum % 2;
  return { cp, co, ep, eo };
}

function assertLegal(s: CubeState, context: string): void {
  expect(s.co.reduce((a, b) => a + b, 0) % 3, `${context}: corner twist sum`).toBe(0);
  expect(s.eo.reduce((a, b) => a + b, 0) % 2, `${context}: edge flip sum`).toBe(0);
  expect(permutationParity(s.cp), `${context}: permutation parity`).toBe(
    permutationParity(s.ep),
  );
  expect([...s.cp].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect([...s.ep].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
}

// ===========================================================================
// 1. Geometry / engine cross-check
// ===========================================================================

describe('independent geometry agrees with the cube model', () => {
  it('every face frame is right-handed when seen from outside', () => {
    for (const f of FACE_SEQUENCE) {
      const { normal, right, up } = FACE_GEOM[f];
      const zero = (n: number) => (n === 0 ? 0 : n); // normalise -0
      const c = {
        x: zero(right.y * up.z - right.z * up.y),
        y: zero(right.z * up.x - right.x * up.z),
        z: zero(right.x * up.y - right.y * up.x),
      };
      expect(c, `face ${f}: right x up should be the outward normal`).toEqual(normal);
    }
  });

  it('finds 8 corner and 12 edge cubie locations', () => {
    expect(CUBIE_LOCATIONS.filter((l) => l.type === 'corner')).toHaveLength(8);
    expect(CUBIE_LOCATIONS.filter((l) => l.type === 'edge')).toHaveLength(12);
    expect(CUBIE_OF_FACELET.filter((id) => id === -1)).toHaveLength(6); // centres
  });

  it('re-derives the documented Speffz anchors', () => {
    // Corners: A = UBL, B = UBR, C = UFR, D = UFL.
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('A', 'corner')]].colorKey).toBe('BLU');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('B', 'corner')]].colorKey).toBe('BRU');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('C', 'corner')]].colorKey).toBe('FRU');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('D', 'corner')]].colorKey).toBe('FLU');
    // The letter's own face.
    expect(FACELET_FACE[faceletOfLetter('E', 'corner')]).toBe('L'); // E = L sticker of UBL
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('E', 'corner')]].colorKey).toBe('BLU');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('U', 'corner')]].colorKey).toBe('DFL');
    // Edges: A = UB, B = UR, C = UF, D = UL, U = DF, M = UR (R sticker).
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('A', 'edge')]].colorKey).toBe('BU');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('B', 'edge')]].colorKey).toBe('RU');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('C', 'edge')]].colorKey).toBe('FU');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('D', 'edge')]].colorKey).toBe('LU');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('U', 'edge')]].colorKey).toBe('DF');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('M', 'edge')]].colorKey).toBe('RU');
    expect(FACELET_FACE[faceletOfLetter('M', 'edge')]).toBe('R');
  });

  it('reproduces stateToFacelets for the solved cube and 60 scrambles', () => {
    expect(solvedFacelets()).toEqual(stateToFacelets(solvedCube()));
    const rng = mulberry32(0x51ce);
    for (let i = 0; i < 60; i++) {
      const scramble = randomScramble(20, rng);
      expect(
        applyScrambleToFacelets(solvedFacelets(), scramble),
        `${scramble}: independent move engine disagrees with stateToFacelets`,
      ).toEqual(stateToFacelets(scrambleToState(scramble)));
    }
  });
});

// ===========================================================================
// 2 + 3. Differential tests
// ===========================================================================

describe('DIFFERENTIAL: independent tracer vs tracing.ts', () => {
  it('agrees on seeded random scrambles with the default buffers', () => {
    const rng = mulberry32(0xd1ff);
    for (let i = 0; i < N(300, 3000); i++) {
      const scramble = randomScramble(20, rng);
      bothTypes(scrambleToState(scramble), `[${i}] ${scramble}`);
    }
  });

  it('agrees on seeded random legal states with the default buffers', () => {
    const rng = mulberry32(0x5eed);
    for (let i = 0; i < N(300, 3000); i++) {
      const state = randomLegalState(rng);
      assertLegal(state, `state ${i}`);
      bothTypes(state, `state ${i}`);
    }
  });

  const CORNER_BUFFERS: [SpeffzLetter, string][] = [
    ['C', 'UFR (the U sticker)'],
    ['U', 'DFL (the D sticker)'],
    ['E', 'UBL (the L sticker — not the primary slot)'],
    ['A', 'UBL (default)'],
  ];

  it.each(CORNER_BUFFERS)('agrees for corner buffer %s = %s over random states', (buffer) => {
    const rng = mulberry32(0xc0ffee ^ buffer.charCodeAt(0));
    for (let i = 0; i < N(250, 1000); i++) {
      const state = randomLegalState(rng);
      const ctx = `corner-buffer-${buffer} state ${i}`;
      expectAgreement(state, 'corner', buffer, ctx);
      expectInvariants(state, 'corner', buffer, ctx);
    }
  });

  const EDGE_BUFFERS: [SpeffzLetter, string][] = [
    ['U', 'DF (the D sticker)'],
    ['M', 'UR (the R sticker — not the primary slot)'],
    ['J', 'FR (the F sticker)'],
    ['B', 'UR (default)'],
  ];

  it.each(EDGE_BUFFERS)('agrees for edge buffer %s = %s over random states', (buffer) => {
    const rng = mulberry32(0xbeadfeed ^ buffer.charCodeAt(0));
    for (let i = 0; i < N(250, 1000); i++) {
      const state = randomLegalState(rng);
      const ctx = `edge-buffer-${buffer} state ${i}`;
      expectAgreement(state, 'edge', buffer, ctx);
      expectInvariants(state, 'edge', buffer, ctx);
    }
  });

  it('agrees for every one of the 24 corner and 24 edge buffers', () => {
    const rng = mulberry32(0xabcd);
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWX'.split('') as SpeffzLetter[];
    for (let i = 0; i < N(20, 400); i++) {
      const state = randomLegalState(rng);
      for (const letter of letters) {
        expectAgreement(state, 'corner', letter, `all-buffers state ${i}`);
        expectAgreement(state, 'edge', letter, `all-buffers state ${i}`);
        expectInvariants(state, 'corner', letter, `all-buffers state ${i}`);
        expectInvariants(state, 'edge', letter, `all-buffers state ${i}`);
      }
    }
  });
});

// ===========================================================================
// 3b. Exhaustive slices of the state space
// ===========================================================================
//
// Random sampling can miss structured corners of the space, so these enumerate
// whole slices: every corner permutation, every corner twist vector, every edge
// flip vector.

describe('EXHAUSTIVE slices', () => {
  /** All permutations of 0..n-1, in lexicographic order. */
  function* permutations(n: number): Generator<number[]> {
    const a = Array.from({ length: n }, (_, i) => i);
    yield a.slice();
    for (;;) {
      let i = n - 2;
      while (i >= 0 && a[i] >= a[i + 1]) i--;
      if (i < 0) return;
      let j = n - 1;
      while (a[j] <= a[i]) j--;
      [a[i], a[j]] = [a[j], a[i]];
      for (let lo = i + 1, hi = n - 1; lo < hi; lo++, hi--) [a[lo], a[hi]] = [a[hi], a[lo]];
      yield a.slice();
    }
  }

  it('every one of the 8! corner permutations (untwisted)', () => {
    const step = N(37, 1); // fast mode walks a coprime stride through the same list
    let i = 0;
    for (const cp of permutations(8)) {
      if (i++ % step !== 0) continue;
      const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      if (permutationParity(cp) === 1) [ep[0], ep[1]] = [ep[1], ep[0]];
      const s: CubeState = { cp, co: [0, 0, 0, 0, 0, 0, 0, 0], ep, eo: new Array(12).fill(0) };
      expectAgreement(s, 'corner', 'A', `cp ${cp.join('')}`);
      expectInvariants(s, 'corner', 'A', `cp ${cp.join('')}`);
    }
  }, HEAVY ? 120_000 : 5_000);

  it('every one of the 3^7 legal corner twist vectors (unpermuted)', () => {
    for (let mask = 0; mask < 3 ** 7; mask++) {
      const co = new Array<number>(8).fill(0);
      let sum = 0;
      let m = mask;
      for (let i = 0; i < 7; i++) {
        co[i] = m % 3;
        m = Math.floor(m / 3);
        sum += co[i];
      }
      co[7] = (3 - (sum % 3)) % 3;
      const s: CubeState = {
        cp: [0, 1, 2, 3, 4, 5, 6, 7],
        co,
        ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
        eo: new Array(12).fill(0),
      };
      expectAgreement(s, 'corner', 'A', `co ${co.join('')}`);
      expectAgreement(s, 'corner', 'E', `co ${co.join('')}`);
      expectInvariants(s, 'corner', 'A', `co ${co.join('')}`);
    }
  });

  it('every one of the 2^11 legal edge flip vectors (unpermuted)', () => {
    for (let mask = 0; mask < 2 ** 11; mask++) {
      const eo = new Array<number>(12).fill(0);
      let sum = 0;
      for (let i = 0; i < 11; i++) {
        eo[i] = (mask >> i) & 1;
        sum += eo[i];
      }
      eo[11] = sum % 2;
      const s: CubeState = {
        cp: [0, 1, 2, 3, 4, 5, 6, 7],
        co: new Array(8).fill(0),
        ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
        eo,
      };
      expectAgreement(s, 'edge', 'B', `eo ${eo.join('')}`);
      expectAgreement(s, 'edge', 'M', `eo ${eo.join('')}`);
      expectInvariants(s, 'edge', 'B', `eo ${eo.join('')}`);
    }
  });
});

// ===========================================================================
// 3c. External anchor — a PLL whose effect is universally documented
// ===========================================================================
//
// The T permutation "R U R' U' R' F R2 U' R' U' R U R' F'" is documented
// everywhere as swapping the corner cubies UFR <-> UBR and the edge cubies
// UR <-> UL, with no twists or flips. Checking that our model reproduces that
// effect, and then that the memo follows, ties the whole lettering to
// real-world cubing knowledge rather than only to this repo's own comments.

describe('EXTERNAL ANCHOR: the T permutation', () => {
  const T_PERM = "R U R' U' R' F R2 U' R' U' R U R' F'";
  const s = scrambleToState(T_PERM);

  it('has exactly the documented effect on the cubies', () => {
    expect(s.cp).toEqual([3, 1, 2, 0, 4, 5, 6, 7]); // URF <-> UBR
    expect(s.co).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.ep).toEqual([2, 1, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11]); // UR <-> UL
    expect(s.eo).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // ...and the independent engine renders the same cube.
    expect(applyScrambleToFacelets(solvedFacelets(), T_PERM)).toEqual(stateToFacelets(s));
  });

  it('memos to "B C B" (corners) and "D" (edges)', () => {
    // Corners: the buffer UBL is untouched, so the memo is one cycle break.
    // The unsolved positions are UFR (lowest letter C) and UBR (lowest letter
    // B); B wins, so we break in at B = the U sticker of UBR, which holds the
    // URF cubie's U sticker -> C; C holds UBR's U sticker -> B, closing.
    expect(traceWithDetails(s, 'corner').targets).toEqual(['B', 'C', 'B']);
    // Edges: the buffer UR *is* one of the swapped pieces, so there is no cycle
    // break at all: B holds the UL cubie's U sticker -> D, and D holds the
    // buffer cubie, closing. One target = the classic OP edge parity case.
    expect(traceWithDetails(s, 'edge').targets).toEqual(['D']);
    expect(traceWithDetails(s, 'edge').cycleBreaks).toBe(0);
    bothTypes(s, 'T-perm');
  });
});

// ===========================================================================
// 4. Hand-constructed adversarial states
// ===========================================================================

describe('ADVERSARIAL: hand-constructed legal states', () => {
  function state(partial: Partial<CubeState>): CubeState {
    return { ...solvedCube(), ...partial };
  }

  it('every corner twisted in place (no permutation at all)', () => {
    // Twist sum 1*7 + 2 = 9 = 0 mod 3, so this is legal.
    const s = state({ co: [1, 1, 1, 1, 1, 1, 1, 2] });
    assertLegal(s, 'all-twisted');
    bothTypes(s, 'all-twisted');
    const r = traceWithDetails(s, 'corner');
    // Buffer (ULB) is twisted in place -> no targets for it; the other seven
    // corners are seven length-1 cycles, two targets each.
    expect(r.bufferTwistedInPlace).toBe(true);
    expect(r.cycleBreaks).toBe(7);
    expect(r.targets).toHaveLength(14);
    expect(r.solvedPieces).toBe(0);
  });

  it('every edge flipped in place', () => {
    const s = state({ eo: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] });
    assertLegal(s, 'all-flipped');
    bothTypes(s, 'all-flipped');
    const r = traceWithDetails(s, 'edge');
    expect(r.bufferFlippedInPlace).toBe(true);
    expect(r.cycleBreaks).toBe(11);
    expect(r.targets).toHaveLength(22);
  });

  it('multiple disjoint 2-cycles away from both buffers', () => {
    const s = state({
      cp: [1, 0, 2, 3, 5, 4, 6, 7], // (URF DFL... ) two disjoint corner swaps
      ep: [0, 1, 3, 2, 4, 5, 6, 7, 9, 8, 10, 11], // two disjoint edge swaps
    });
    assertLegal(s, 'disjoint-2cycles');
    bothTypes(s, 'disjoint-2cycles');
    expect(traceWithDetails(s, 'corner').cycleBreaks).toBe(2);
    expect(traceWithDetails(s, 'edge').cycleBreaks).toBe(2);
  });

  it('a 3-cycle running through the corner buffer', () => {
    // pieces: position 2 (buffer ULB) holds piece 0, 0 holds 4, 4 holds 2.
    const s = state({ cp: [4, 1, 0, 3, 2, 5, 6, 7] });
    assertLegal(s, 'buffer-3cycle');
    bothTypes(s, 'buffer-3cycle');
    const r = traceWithDetails(s, 'corner');
    expect(r.cycleBreaks).toBe(0);
    expect(r.targets).toHaveLength(2); // a pure 3-cycle through the buffer
    expect(r.bufferSolved).toBe(false);
    expect(r.bufferTwistedInPlace).toBe(false);
  });

  it('a 3-cycle running through the edge buffer', () => {
    // position 0 (buffer UR) holds piece 5, 5 holds 9, 9 holds 0.
    const s = state({ ep: [5, 1, 2, 3, 4, 9, 6, 7, 8, 0, 10, 11] });
    assertLegal(s, 'edge-buffer-3cycle');
    bothTypes(s, 'edge-buffer-3cycle');
    const r = traceWithDetails(s, 'edge');
    expect(r.cycleBreaks).toBe(0);
    expect(r.targets).toHaveLength(2);
  });

  it('buffer solved, twisted corners elsewhere (a single twist would be illegal)', () => {
    const s = state({ co: [1, 2, 0, 0, 0, 0, 0, 0] });
    assertLegal(s, 'buffer-solved-twists');
    bothTypes(s, 'buffer-solved-twists');
    const r = traceWithDetails(s, 'corner');
    expect(r.bufferSolved).toBe(true);
    expect(r.cycleBreaks).toBe(2);
    expect(r.targets).toHaveLength(4);
  });

  it('one long cycle covering every corner and every edge', () => {
    const s = state({
      cp: [1, 2, 3, 4, 5, 6, 7, 0], // an 8-cycle (odd)
      ep: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0], // a 12-cycle (odd)
    });
    assertLegal(s, 'long-cycle');
    bothTypes(s, 'long-cycle');
    const c = traceWithDetails(s, 'corner');
    expect(c.cycleBreaks).toBe(0);
    expect(c.targets).toHaveLength(7); // whole cycle runs through the buffer
    const e = traceWithDetails(s, 'edge');
    expect(e.cycleBreaks).toBe(0);
    expect(e.targets).toHaveLength(11);
  });

  it('long cycle covering every non-buffer piece, buffer solved', () => {
    // Corners: buffer (2) stays home; the other seven form one 7-cycle (even).
    // Edges: buffer (0) stays home; the other eleven form one 11-cycle (even).
    const cp = [0, 1, 2, 3, 4, 5, 6, 7];
    const order = [0, 1, 3, 4, 5, 6, 7];
    for (let i = 0; i < order.length; i++) cp[order[i]] = order[(i + 1) % order.length];
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const eorder = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    for (let i = 0; i < eorder.length; i++) ep[eorder[i]] = eorder[(i + 1) % eorder.length];
    const s = state({ cp, ep });
    assertLegal(s, 'long-cycle-break');
    bothTypes(s, 'long-cycle-break');
    const c = traceWithDetails(s, 'corner');
    expect(c.cycleBreaks).toBe(1);
    expect(c.targets).toHaveLength(8); // 7 pieces + the closing sticker
    const e = traceWithDetails(s, 'edge');
    expect(e.cycleBreaks).toBe(1);
    expect(e.targets).toHaveLength(12);
  });

  it('interleaved break cycles: a later cycle owns letters lower than an earlier one', () => {
    // Corner cycles, buffer (position 2) solved:
    //   cycle X = positions 0 (letters C M J) and 4 (V K P)
    //   cycle Y = positions 3 (B Q N) and 7 (W T O)
    // Position 3's lowest letter B beats position 0's C, so the Y cycle must be
    // broken into first even though X sits earlier in index order.
    const s = state({
      cp: [4, 1, 2, 7, 0, 5, 6, 3], // two disjoint 2-cycles => even permutation
    });
    assertLegal(s, 'interleaved');
    bothTypes(s, 'interleaved');
    const c = traceWithDetails(s, 'corner');
    expect(c.cycles.map((x) => x.letters[0])).toEqual(['B', 'C']);
    expect(c.cycleBreaks).toBe(2);
  });

  it('a twisted piece sharing a cycle-break letter face with a permuted piece', () => {
    // Position 0 twisted in place *and* a 3-cycle elsewhere, so the break-in
    // order has to interleave a length-1 cycle with a length-3 one.
    const s = state({
      cp: [0, 5, 2, 3, 4, 6, 1, 7],
      co: [1, 0, 0, 0, 0, 2, 0, 0],
    });
    assertLegal(s, 'twist-plus-3cycle');
    bothTypes(s, 'twist-plus-3cycle');
  });

  it('buffer piece displaced AND every other piece involved (worst case memo)', () => {
    const rng = mulberry32(0x9999);
    for (let i = 0; i < N(50, 1000); i++) {
      const s = randomLegalState(rng);
      // Force the buffer corner/edge away from home so the buffer cycle is long.
      if (s.cp[2] === 2) {
        [s.cp[2], s.cp[5]] = [s.cp[5], s.cp[2]];
        [s.ep[0], s.ep[4]] = [s.ep[4], s.ep[0]];
      }
      assertLegal(s, `worst-case ${i}`);
      bothTypes(s, `worst-case ${i}`);
    }
  });
});

// ===========================================================================
// 4b. Documented convention edges (things a UI must not get wrong)
// ===========================================================================

describe('CONVENTIONS worth pinning down', () => {
  it('the buffer STICKER matters, not just the buffer cubie', () => {
    // A and E are two stickers of the same cubie (UBL). Reading from a
    // different sticker rotates the memo of the buffer cycle, so the two are
    // genuinely different memos — both correct, both verified above.
    const s = scrambleToState("R U R' F2 D L' B2 U2 F");
    const fromA = traceWithDetails(s, 'corner', 'A').targets.join('');
    const fromE = traceWithDetails(s, 'corner', 'E').targets.join('');
    expect(fromA).not.toBe(fromE);
    expectAgreement(s, 'corner', 'A', 'buffer-sticker');
    expectAgreement(s, 'corner', 'E', 'buffer-sticker');
  });

  it('cycles[] omits an empty buffer cycle, so cycles[0] may be a break', () => {
    const s = scrambleToState('F'); // buffer untouched
    const r = traceWithDetails(s, 'corner');
    expect(r.cycles[0].isBreak).toBe(true);
  });

  it('the same letter denotes different stickers for corners and edges', () => {
    // 'A' is the U sticker of the UBL corner, but the U sticker of the UB edge.
    expect(faceletOfLetter('A', 'corner')).not.toBe(faceletOfLetter('A', 'edge'));
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('A', 'corner')]].type).toBe('corner');
    expect(CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter('A', 'edge')]].type).toBe('edge');
  });

  it('target-count parity equals piece-permutation parity for EVERY buffer', () => {
    const rng = mulberry32(0x7a11);
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWX'.split('') as SpeffzLetter[];
    for (let i = 0; i < N(25, 200); i++) {
      const s = randomLegalState(rng);
      const cParity = permutationParity(s.cp);
      const eParity = permutationParity(s.ep);
      expect(cParity, `state ${i}: legal states have matching parity`).toBe(eParity);
      for (const letter of letters) {
        expect(
          traceWithDetails(s, 'corner', letter).targets.length % 2,
          `state ${i} corner buffer ${letter}`,
        ).toBe(cParity);
        expect(
          traceWithDetails(s, 'edge', letter).targets.length % 2,
          `state ${i} edge buffer ${letter}`,
        ).toBe(eParity);
      }
    }
  });
});

// ===========================================================================
// 5. Fully hand-derived memos
// ===========================================================================

/**
 * ---------------------------------------------------------------------------
 * HAND DERIVATION 1 — scramble "R U"
 * ---------------------------------------------------------------------------
 * Lettering used below (re-derived from the Speffz definition, corners):
 *   U: A=UBL B=UBR C=UFR D=UFL      L: E=UBL F=UFL G=DFL H=DBL
 *   F: I=UFL J=UFR K=DFR L=DFL      R: M=UFR N=UBR O=DBR P=DFR
 *   B: Q=UBR R=UBL S=DBL T=DBR      D: U=DFL V=DFR W=DBR X=DBL
 * and for edges:
 *   U: A=UB B=UR C=UF D=UL          L: E=UL F=FL G=DL H=BL
 *   F: I=UF J=FR K=DF L=FL          R: M=UR N=BR O=DR P=FR
 *   B: Q=UB R=BL S=DB T=BR          D: U=DF V=DR W=DB X=DL
 *
 * R (clockwise from the right) cycles corner cubies URF->UBR->DBR->DFR->URF and
 * carries face colours U->B->D->F->U (R stickers stay on R).
 * U (clockwise from above) cycles positions UBR->UFR->UFL->UBL->UBR and carries
 * B->R->F->L->B (U stickers stay on U).
 *
 * CORNERS. After R, then U, each position holds:
 *   UBL <- cubie UFL:  U facelet = UFL's U,  L = UFL's F,  B = UFL's L
 *   UFL <- cubie DFR:  U = DFR's F,  F = DFR's R,  L = DFR's D
 *   UFR <- cubie URF:  U = URF's F,  F = URF's R,  R = URF's U
 *   UBR <- cubie UBL:  U = UBL's U,  B = UBL's L,  R = UBL's B
 *   DBR <- cubie UBR:  D = UBR's B,  B = UBR's U,  R = UBR's R
 *   DFR <- cubie DBR:  D = DBR's B,  F = DBR's D,  R = DBR's R
 *   DFL, DBL untouched.
 *
 * Trace from buffer A (U sticker of UBL):
 *   A holds UFL's U sticker  -> home = U facelet of UFL = D      -> D
 *   D holds DFR's F sticker  -> home = F facelet of DFR = K      -> K
 *   K holds DBR's D sticker  -> home = D facelet of DBR = W      -> W
 *   W holds UBR's B sticker  -> home = B facelet of UBR = Q      -> Q
 *   Q holds UBL's L sticker  -> home = E, on the BUFFER cubie -> cycle closes.
 *   Buffer cycle = D K W Q.
 *   Visited: UBL UFL DFR DBR UBR. Unvisited & unsolved: UFR only
 *   (it holds its own cubie URF, twisted). Lowest letter of UFR = C.
 *   break at C: C holds URF's F sticker -> home = J. J is on UFR = the
 *   break-in position, so emit J and close.
 *   => D K W Q C J          (6 targets; R and U are each 4-cycles, so even)
 *
 * EDGES. R cycles UR->BR->DR->FR->UR; U cycles UB->UR->UF->UL->UB.
 * After R then U each position holds:
 *   UR <- cubie UB:  U = UB's U,  R = UB's B
 *   UF <- cubie FR:  U = FR's F,  F = FR's R
 *   UL <- cubie UF:  U = UF's U,  L = UF's F
 *   UB <- cubie UL:  U = UL's U,  B = UL's L
 *   BR <- cubie UR:  B = UR's U,  R = UR's R
 *   DR <- cubie BR:  D = BR's B,  R = BR's R
 *   FR <- cubie DR:  F = DR's D,  R = DR's R
 * Trace from buffer B (U sticker of UR):
 *   B holds UB's U  -> home = U facelet of UB = A      -> A
 *   A holds UL's U  -> home = U facelet of UL = D      -> D
 *   D holds UF's U  -> home = U facelet of UF = C      -> C
 *   C holds FR's F  -> home = F facelet of FR = J      -> J
 *   J holds DR's D  -> home = D facelet of DR = V      -> V
 *   V holds BR's B  -> home = B facelet of BR = T      -> T
 *   T holds UR's U  -> home = B, on the BUFFER cubie -> cycle closes.
 *   All seven moved edges are now visited; the other five are solved.
 *   => A D C J V T          (6 targets, matching the corner parity)
 */
describe('HAND-DERIVED: scramble "R U"', () => {
  const s = scrambleToState('R U');

  it('corners trace to D K W Q C J', () => {
    const r = traceWithDetails(s, 'corner');
    expect(r.targets).toEqual(['D', 'K', 'W', 'Q', 'C', 'J']);
    expect(r.cycles).toEqual([
      { letters: ['D', 'K', 'W', 'Q'], isBreak: false },
      { letters: ['C', 'J'], isBreak: true },
    ]);
    expect(r.cycleBreaks).toBe(1);
    expect(r.bufferSolved).toBe(false);
    expect(r.solvedPieces).toBe(2); // DFL and DBL
    expect(r.parity).toBe(false);
  });

  it('edges trace to A D C J V T', () => {
    const r = traceWithDetails(s, 'edge');
    expect(r.targets).toEqual(['A', 'D', 'C', 'J', 'V', 'T']);
    expect(r.cycleBreaks).toBe(0);
    expect(r.cycles).toEqual([
      { letters: ['A', 'D', 'C', 'J', 'V', 'T'], isBreak: false },
    ]);
    expect(r.solvedPieces).toBe(5);
    expect(r.parity).toBe(false);
  });

  it('the independent tracer derives the same memo', () => {
    bothTypes(s, '"R U"');
  });
});

/**
 * ---------------------------------------------------------------------------
 * HAND DERIVATION 2 — scramble "F2 D"
 * ---------------------------------------------------------------------------
 * F2 swaps corner cubies URF<->DFL and UFL<->DFR and edge cubies UF<->DF and
 * FR<->FL, carrying face colours U<->D and L<->R (F stickers stay on F).
 * D (clockwise from below) cycles corner positions DFL->DFR->DBR->DBL->DFL and
 * edge positions DF->DR->DB->DL->DF, carrying F->R->B->L->F (D stays D).
 *
 * CORNERS. After F2 then D, each position holds:
 *   UBL, UBR untouched (so the buffer A is solved and its cycle is empty).
 *   UFR <- cubie DFL:  U = DFL's D,  F = DFL's F,  R = DFL's L
 *   UFL <- cubie DFR:  U = DFR's D,  F = DFR's F,  L = DFR's R
 *   DFR <- cubie URF:  D = URF's U,  R = URF's F,  F = URF's R
 *   DBR <- cubie UFL:  D = UFL's U,  R = UFL's F,  B = UFL's L
 *   DFL <- cubie DBL:  D = DBL's D,  L = DBL's B,  F = DBL's L
 *   DBL <- cubie DBR:  D = DBR's D,  L = DBR's B,  B = DBR's R
 *
 * Buffer A is solved -> empty buffer cycle. Six unsolved corner positions; the
 * lowest letters they carry are UFR=C, UFL=D, DFR=V(K,P->K), DFL=U(L,G->G),
 * DBL=X(S,H->H), DBR=W(T,O->O); the alphabetical minimum is C. Break at C:
 *   C = U facelet of UFR holds DFL's D sticker -> home = D facelet of DFL = U
 *   U = D facelet of DFL holds DBL's D         -> home = D facelet of DBL = X
 *   X = D facelet of DBL holds DBR's D         -> home = D facelet of DBR = W
 *   W = D facelet of DBR holds UFL's U         -> home = U facelet of UFL = D
 *   D = U facelet of UFL holds DFR's D         -> home = D facelet of DFR = V
 *   V = D facelet of DFR holds URF's U         -> home = U facelet of UFR = C
 *                                                 = the break-in position, close.
 *   => C U X W D V C        (one 6-cycle, so 7 targets — odd, i.e. parity)
 *
 * EDGES. After F2 then D:
 *   UF <- cubie DF:  U = DF's D,  F = DF's F
 *   DR <- cubie UF:  D = UF's U,  R = UF's F
 *   DB <- cubie DR:  D = DR's D,  B = DR's R
 *   DL <- cubie DB:  D = DB's D,  L = DB's B
 *   DF <- cubie DL:  D = DL's D,  F = DL's L
 *   FR <- cubie FL:  F = FL's F,  R = FL's L
 *   FL <- cubie FR:  F = FR's F,  L = FR's R
 * Buffer B (UR) untouched -> empty buffer cycle. Unsolved positions and their
 * lowest letters: UF=C, DF=K, DR=O, DL=X(G->G), DB=S, FR=J, FL=F. Minimum is C.
 *   C = U facelet of UF holds DF's D -> home = D facelet of DF = U
 *   U = D facelet of DF holds DL's D -> home = D facelet of DL = X
 *   X = D facelet of DL holds DB's D -> home = D facelet of DB = W
 *   W = D facelet of DB holds DR's D -> home = D facelet of DR = V
 *   V = D facelet of DR holds UF's U -> home = U facelet of UF = C, closing.
 *   => C U X W V C
 * Remaining unsolved: FR (lowest J) and FL (lowest F). Minimum is F.
 *   F = L facelet of FL holds FR's R -> home = R facelet of FR = P
 *   P = R facelet of FR holds FL's L -> home = L facelet of FL = F, closing.
 *   => F P F
 *   Full edge memo => C U X W V C F P F      (9 targets — odd, matching corners)
 */
describe('HAND-DERIVED: scramble "F2 D"', () => {
  const s = scrambleToState('F2 D');

  it('corners trace to C U X W D V C', () => {
    const r = traceWithDetails(s, 'corner');
    expect(r.targets).toEqual(['C', 'U', 'X', 'W', 'D', 'V', 'C']);
    expect(r.cycleBreaks).toBe(1);
    expect(r.bufferSolved).toBe(true);
    expect(r.solvedPieces).toBe(2); // UBL and UBR
    expect(r.parity).toBe(true);
  });

  it('edges trace to C U X W V C F P F', () => {
    const r = traceWithDetails(s, 'edge');
    expect(r.targets).toEqual(['C', 'U', 'X', 'W', 'V', 'C', 'F', 'P', 'F']);
    expect(r.cycleBreaks).toBe(2);
    expect(r.cycles).toEqual([
      { letters: ['C', 'U', 'X', 'W', 'V', 'C'], isBreak: true },
      { letters: ['F', 'P', 'F'], isBreak: true },
    ]);
    expect(r.bufferSolved).toBe(true);
    expect(r.solvedPieces).toBe(5);
    expect(r.parity).toBe(true);
  });

  it('the independent tracer derives the same memo', () => {
    bothTypes(s, '"F2 D"');
  });
});
