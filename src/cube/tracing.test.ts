import { describe, expect, it } from 'vitest';
import { applyMoves, clone, solvedCube } from './CubeState';
import { mulberry32, randomScramble, scrambleToState } from './scramble';
import { letterToSticker, stickerToPieceName } from './speffz';
import {
  groupIntoPairs,
  traceCorners,
  traceEdges,
  traceWithDetails,
} from './tracing';
import type { CubeState, PieceType, SpeffzLetter } from './types';

// ---------------------------------------------------------------------------
// A pure-maths model of "execute one Old-Pochmann-style target".
//
// A target letter T means: swap the piece at the buffer position with the piece
// at T's position, oriented so that the sticker that was showing at the buffer
// sticker location ends up on sticker location T (and vice versa). This is the
// mathematical content of an OP swap, with no algorithms involved.
// ---------------------------------------------------------------------------
function executeTargets(
  state: CubeState,
  targets: SpeffzLetter[],
  type: PieceType,
  buffer: SpeffzLetter,
): CubeState {
  const s = clone(state);
  const n = type === 'corner' ? 3 : 2;
  const perm = type === 'corner' ? s.cp : s.ep;
  const orient = type === 'corner' ? s.co : s.eo;
  const mod = (x: number) => ((x % n) + n) % n;

  const buf = letterToSticker(buffer, type);

  for (const target of targets) {
    const tgt = letterToSticker(target, type);
    if (tgt.pieceIndex === buf.pieceIndex) {
      throw new Error(`target ${target} lies on the buffer piece`);
    }
    const bufferPiece = perm[buf.pieceIndex];
    const bufferOrient = orient[buf.pieceIndex];
    const targetPiece = perm[tgt.pieceIndex];
    const targetOrient = orient[tgt.pieceIndex];

    // Which sticker of each piece is currently visible at each location?
    const visibleAtBuffer = mod(buf.orientation - bufferOrient);
    const visibleAtTarget = mod(tgt.orientation - targetOrient);

    // The buffer's piece lands at the target with its visible sticker on slot
    // tgt.orientation, and vice versa.
    perm[tgt.pieceIndex] = bufferPiece;
    orient[tgt.pieceIndex] = mod(tgt.orientation - visibleAtBuffer);
    perm[buf.pieceIndex] = targetPiece;
    orient[buf.pieceIndex] = mod(buf.orientation - visibleAtTarget);
  }
  return s;
}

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

// ---------------------------------------------------------------------------

describe('solved cube', () => {
  it('produces no targets at all', () => {
    const s = solvedCube();
    expect(traceCorners(s)).toEqual([]);
    expect(traceEdges(s)).toEqual([]);
  });

  it('reports everything solved in the detailed result', () => {
    const s = solvedCube();
    const c = traceWithDetails(s, 'corner');
    expect(c).toMatchObject({
      targets: [],
      cycles: [],
      cycleBreaks: 0,
      solvedPieces: 8,
      bufferSolved: true,
      bufferTwistedInPlace: false,
      parity: false,
    });
    const e = traceWithDetails(s, 'edge');
    expect(e).toMatchObject({
      targets: [],
      cycleBreaks: 0,
      solvedPieces: 12,
      bufferSolved: true,
      parity: false,
    });
  });
});

/**
 * ===========================================================================
 * ANCHOR TEST — hand-derived tracing after a single F turn.
 * ===========================================================================
 *
 * F touches neither the corner buffer (A = UBL) nor the edge buffer (B = UR),
 * so both buffers stay solved and the whole memo comes from cycle breaks.
 *
 * CORNERS after F. F cycles URF -> DFR -> DLF -> UFL -> URF, so:
 *   position URF now holds the UFL piece,
 *   position UFL now holds the DLF piece,
 *   position DLF now holds the DFR piece,
 *   position DFR now holds the URF piece.
 *
 * Buffer (UBL) is untouched -> its cycle is empty. Break in on the lowest
 * unsolved letter. Unsolved corner positions and their lowest letters:
 *   URF -> {C (U), M (R), J (F)}  => C
 *   UFL -> {D (U), I (F), F (L)}  => D
 *   DFR -> {V (D), K (F), P (R)}  => K
 *   DLF -> {U (D), G (L), L (F)}  => G
 * Lowest overall is C, so we break in at C (the U sticker of UFR).
 *
 * An F turn carries face colours U -> R -> D -> L -> U (F itself stays put),
 * which is what tells us *which* sticker of each cubie is showing where.
 *
 *   at C  (U sticker of URF): the cubie there is UFL. F maps L -> U, so the
 *         sticker facing U is UFL's L sticker, whose home is the L facelet of
 *         UFL = letter F.                                        -> emit F
 *   at F  (L sticker of UFL): the cubie there is DLF. F maps D -> L, so the
 *         sticker facing L is DLF's D sticker, home = letter U.  -> emit U
 *   at U  (D sticker of DLF): the cubie there is DFR. F maps R -> D, so the
 *         sticker facing D is DFR's R sticker, home = letter P.  -> emit P
 *   at P  (R sticker of DFR): the cubie there is URF. F maps U -> R, so the
 *         sticker facing R is URF's U sticker, home = letter C.  -> emit C
 *   C is the break-in position, so the cycle closes here.
 *
 *   => C F U P C   (5 targets; the corner permutation is a 4-cycle, so odd)
 *
 * EDGES after F. F cycles UF -> FR -> DF -> FL -> UF and flips all four.
 * Buffer (UR) untouched. Unsolved edge positions and lowest letters:
 *   UF -> {C (U), I (F)} => C ;  DF -> {U (D), K (F)} => K
 *   FR -> {J (F), P (R)} => J ;  FL -> {L (F), F (L)} => F
 * Lowest is C, break in at C (the U sticker of UF).
 *
 *   at C: the piece at UF is FL, flipped, so the sticker facing U is FL's
 *         L sticker, whose home is the L facelet of FL = letter F. -> emit F
 *   at F: the piece at FL is DF, flipped, so the sticker facing L is DF's
 *         D sticker, home = letter U.                             -> emit U
 *   at U: the piece at DF is FR, flipped, so the sticker facing D is FR's
 *         R sticker, home = letter P.                             -> emit P
 *   at P: the piece at FR is UF, flipped, so the sticker facing R is UF's
 *         U sticker, home = letter C.  Cycle closes.              -> emit C
 *
 *   => C F U P C   (5 targets, matching the corner parity, as it must)
 */
describe('anchor: hand-derived trace after "F"', () => {
  const s = applyMoves(solvedCube(), 'F');

  it('traces corners to C F U P C', () => {
    expect(traceCorners(s)).toEqual(['C', 'F', 'U', 'P', 'C']);
  });

  it('traces edges to C F U P C', () => {
    expect(traceEdges(s)).toEqual(['C', 'F', 'U', 'P', 'C']);
  });

  it('reports one cycle break each and untouched buffers', () => {
    const c = traceWithDetails(s, 'corner');
    expect(c.cycleBreaks).toBe(1);
    expect(c.bufferSolved).toBe(true);
    expect(c.solvedPieces).toBe(4);
    expect(c.parity).toBe(true);
    expect(c.cycles).toEqual([{ letters: ['C', 'F', 'U', 'P', 'C'], isBreak: true }]);

    const e = traceWithDetails(s, 'edge');
    expect(e.cycleBreaks).toBe(1);
    expect(e.bufferSolved).toBe(true);
    expect(e.solvedPieces).toBe(8);
    expect(e.parity).toBe(true);
  });

  it('executing those targets solves every non-buffer piece', () => {
    expectTargetsSolve(s, 'corner', 'A');
    expectTargetsSolve(s, 'edge', 'B');
  });
});

/**
 * ===========================================================================
 * ANCHOR TEST 2 — hand-derived tracing after "F2".
 * ===========================================================================
 *
 * F2 makes two disjoint 2-cycles of corners (URF <-> DLF, UFL <-> DFR) and two
 * of edges (UF <-> DF, FR <-> FL), with no twists or flips. The buffers are
 * untouched, so we get two cycle breaks per piece type, each costing 3 targets.
 *
 * CORNERS: lowest unsolved letter is C (URF). At C the piece is DLF showing its
 * D sticker (F2 preserves the U/D-ness of these stickers), home = U. At U the
 * piece is URF showing its U sticker, home = C, which closes the cycle: C U C.
 * The remaining unsolved corners are UFL (lowest letter D) and DFR (lowest K);
 * break in at D. At D the piece is DFR showing its D sticker, home = V. At V
 * the piece is UFL showing its U sticker, home = D, closing: D V D.
 *   => C U C D V D
 *
 * EDGES: lowest unsolved letter is C (UF). At C sits DF's D sticker -> U; at U
 * sits UF's U sticker -> C, closing: C U C. Remaining: FR (lowest J) and FL
 * (lowest F); break in at F. At F sits FR's R sticker -> P; at P sits FL's L
 * sticker -> F, closing: F P F.
 *   => C U C F P F
 */
describe('anchor: hand-derived trace after "F2" (two disjoint 2-cycles)', () => {
  const s = applyMoves(solvedCube(), 'F2');

  it('traces corners to C U C D V D with two cycle breaks', () => {
    const r = traceWithDetails(s, 'corner');
    expect(r.targets).toEqual(['C', 'U', 'C', 'D', 'V', 'D']);
    expect(r.cycleBreaks).toBe(2);
    expect(r.cycles).toEqual([
      { letters: ['C', 'U', 'C'], isBreak: true },
      { letters: ['D', 'V', 'D'], isBreak: true },
    ]);
    expect(r.parity).toBe(false);
  });

  it('traces edges to C U C F P F with two cycle breaks', () => {
    const r = traceWithDetails(s, 'edge');
    expect(r.targets).toEqual(['C', 'U', 'C', 'F', 'P', 'F']);
    expect(r.cycleBreaks).toBe(2);
  });

  it('cycleBreaks is at least 1 for two disjoint 2-cycles away from the buffer', () => {
    expect(traceWithDetails(s, 'corner').cycleBreaks).toBeGreaterThanOrEqual(1);
    expect(traceWithDetails(s, 'edge').cycleBreaks).toBeGreaterThanOrEqual(1);
  });

  it('executing those targets solves every non-buffer piece', () => {
    expectTargetsSolve(s, 'corner', 'A');
    expectTargetsSolve(s, 'edge', 'B');
  });
});

describe('pieces twisted or flipped in place', () => {
  it('a single twisted corner yields two targets on that same piece', () => {
    // URF (corner position 0) twisted one step clockwise, everything else solved.
    const s = solvedCube();
    s.co[0] = 1;

    const targets = traceCorners(s);
    expect(targets).toHaveLength(2);
    // Both targets are stickers of the URF cubie: C (U), M (R), J (F).
    for (const t of targets) {
      expect(letterToSticker(t, 'corner').pieceIndex).toBe(0);
    }
    expect(new Set(targets).size).toBe(2);
    // Concretely: break in on the lowest letter of URF (C), and the sticker
    // now facing U is the piece's F sticker, whose home is J.
    expect(targets).toEqual(['C', 'J']);
    expect(traceWithDetails(s, 'corner').cycleBreaks).toBe(1);
  });

  it('a single flipped edge yields two targets on that same piece', () => {
    // UF (edge position 1) flipped, everything else solved.
    const s = solvedCube();
    s.eo[1] = 1;

    const targets = traceEdges(s);
    expect(targets).toHaveLength(2);
    for (const t of targets) {
      expect(letterToSticker(t, 'edge').pieceIndex).toBe(1);
    }
    expect(targets).toEqual(['C', 'I']);
    expect(traceWithDetails(s, 'edge').cycleBreaks).toBe(1);
  });

  it('two targets on a twisted corner really do solve it', () => {
    const s = solvedCube();
    s.co[0] = 1;
    const after = executeTargets(s, traceCorners(s), 'corner', 'A');
    expect(after.cp[0]).toBe(0);
    expect(after.co[0]).toBe(0);
  });

  it('two targets on a flipped edge really do solve it', () => {
    const s = solvedCube();
    s.eo[1] = 1;
    const after = executeTargets(s, traceEdges(s), 'edge', 'B');
    expect(after.ep[1]).toBe(1);
    expect(after.eo[1]).toBe(0);
  });
});

describe('twisted / flipped buffer', () => {
  it('a twisted corner buffer with everything else solved yields no targets', () => {
    const s = solvedCube();
    s.co[2] = 1; // ULB = corner buffer position for letter A
    const r = traceWithDetails(s, 'corner');
    expect(r.targets).toEqual([]);
    expect(r.bufferTwistedInPlace).toBe(true);
    expect(r.bufferSolved).toBe(false);
    expect(r.cycleBreaks).toBe(0);
  });

  it('a flipped edge buffer with everything else solved yields no targets', () => {
    const s = solvedCube();
    s.eo[0] = 1; // UR = edge buffer position for letter B
    const r = traceWithDetails(s, 'edge');
    expect(r.targets).toEqual([]);
    expect(r.bufferTwistedInPlace).toBe(true);
    expect(r.bufferFlippedInPlace).toBe(true);
    expect(r.bufferSolved).toBe(false);
  });

  it('a twisted buffer never suppresses the rest of the memo', () => {
    const s = applyMoves(solvedCube(), 'F');
    s.co[2] = 1;
    const r = traceWithDetails(s, 'corner');
    expect(r.bufferTwistedInPlace).toBe(true);
    expect(r.targets).toEqual(['C', 'F', 'U', 'P', 'C']);
  });
});

// ---------------------------------------------------------------------------
// Shared assertion used by the property test and the anchor tests.
// ---------------------------------------------------------------------------
function expectTargetsSolve(
  state: CubeState,
  type: PieceType,
  buffer: SpeffzLetter,
  context = '',
): SpeffzLetter[] {
  const targets = traceWithDetails(state, type, buffer).targets;
  const bufferPiece = letterToSticker(buffer, type).pieceIndex;

  // No target may ever sit on the buffer piece's position.
  for (const t of targets) {
    expect(
      letterToSticker(t, type).pieceIndex,
      `${context} target ${t} (${stickerToPieceName(t, type)}) is on the buffer`,
    ).not.toBe(bufferPiece);
  }

  const after = executeTargets(state, targets, type, buffer);
  const perm = type === 'corner' ? after.cp : after.ep;
  const orient = type === 'corner' ? after.co : after.eo;

  for (let p = 0; p < perm.length; p++) {
    if (p === bufferPiece) continue;
    expect(perm[p], `${context} piece at position ${p} after ${targets.join('')}`).toBe(p);
    expect(orient[p], `${context} orientation at position ${p}`).toBe(0);
  }
  // For a legal cube state the buffer necessarily ends solved too, because the
  // swap operation preserves the total orientation sum.
  expect(perm[bufferPiece]).toBe(bufferPiece);
  expect(orient[bufferPiece]).toBe(0);

  return targets;
}

describe('PROPERTY: tracing solves every non-buffer piece', () => {
  it('holds for 200 seeded random scrambles with the default buffers', () => {
    const rng = mulberry32(0xbeef);
    for (let i = 0; i < 200; i++) {
      const scramble = randomScramble(20, rng);
      const state = scrambleToState(scramble);

      const cornerTargets = expectTargetsSolve(state, 'corner', 'A', `[${i}] ${scramble}`);
      const edgeTargets = expectTargetsSolve(state, 'edge', 'B', `[${i}] ${scramble}`);

      // Parity consistency: the two memos always have the same parity, and it
      // matches the permutation parity of the cube.
      expect(
        cornerTargets.length % 2,
        `[${i}] ${scramble}: corner/edge target parity mismatch`,
      ).toBe(edgeTargets.length % 2);
      expect(cornerTargets.length % 2).toBe(permutationParity(state.cp));
      expect(edgeTargets.length % 2).toBe(permutationParity(state.ep));
    }
  });

  it('holds for alternative buffers', () => {
    const rng = mulberry32(0xf00d);
    // Corner buffer C = the U sticker of UFR; edge buffer U = the D sticker of DF.
    for (let i = 0; i < 60; i++) {
      const scramble = randomScramble(20, rng);
      const state = scrambleToState(scramble);
      expectTargetsSolve(state, 'corner', 'C', `[${i}] ${scramble}`);
      expectTargetsSolve(state, 'edge', 'U', `[${i}] ${scramble}`);
    }
  });

  it('holds for a buffer sticker that is not the primary slot of its position', () => {
    const rng = mulberry32(0x1234);
    // Corner buffer E = the L sticker of UBL (slot 1); edge buffer M = the R
    // sticker of UR (slot 1).
    for (let i = 0; i < 60; i++) {
      const scramble = randomScramble(20, rng);
      const state = scrambleToState(scramble);
      expectTargetsSolve(state, 'corner', 'E', `[${i}] ${scramble}`);
      expectTargetsSolve(state, 'edge', 'M', `[${i}] ${scramble}`);
    }
  });

  it('is deterministic', () => {
    const state = scrambleToState("R U R' F2 D L' B2 U2 F");
    expect(traceCorners(state)).toEqual(traceCorners(clone(state)));
    expect(traceEdges(state)).toEqual(traceEdges(clone(state)));
  });

  it('does not mutate the state it traces', () => {
    const rng = mulberry32(5);
    const state = scrambleToState(randomScramble(20, rng));
    const before = JSON.stringify(state);
    traceCorners(state);
    traceEdges(state);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('groupIntoPairs', () => {
  it('pairs an even sequence', () => {
    expect(groupIntoPairs(['K', 'R', 'B', 'T', 'N', 'F', 'D', 'G'])).toEqual([
      'KR', 'BT', 'NF', 'DG',
    ]);
  });

  it('leaves a trailing single letter when odd', () => {
    expect(groupIntoPairs(['K', 'R', 'B'])).toEqual(['KR', 'B']);
  });

  it('handles the empty memo', () => {
    expect(groupIntoPairs([])).toEqual([]);
  });
});
