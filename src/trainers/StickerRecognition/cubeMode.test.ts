/**
 * Scrambled-cube cards: the TARGET answer is the only genuinely new piece of
 * cube maths in this trainer, so it is checked three ways —
 *
 *   1. by hand, on a single quarter turn,
 *   2. against the solved cube, where target must collapse onto position,
 *   3. against the renderer, over seeded scrambles: the colour of the
 *      highlighted facelet must be the home face of the target letter.
 */

import { describe, expect, it } from 'vitest';
import type { PieceType, SpeffzLetter } from '../../cube';
import {
  ALL_LETTERS,
  isSpeffzLetter,
  letterFace,
  letterToFacelet,
  mulberry32,
  randomScramble,
  scrambleToState,
  solvedCube,
  stateToFacelets,
} from '../../cube';
import { SCRAMBLE_LENGTH, buildCardCube, positionShowingTarget, targetLetter } from './cubeMode';
import { DEFAULT_CONFIG } from './shared';

const PIECE_TYPES: PieceType[] = ['corner', 'edge'];

// ---------------------------------------------------------------------------
// 1. Hand-checked, on the single move R
// ---------------------------------------------------------------------------

describe('targetLetter — hand-derived, scramble "R"', () => {
  const state = scrambleToState('R');

  it('traces corner C to K', () => {
    // C is letter index 2 -> facelet 9*0 + [0,2,8,6][2] = 8, which is
    // CORNER_FACELETS[0][0]: corner position 0 (URF), slot 0 (the U facelet).
    //
    // After R:  cp = [4,1,2,0,7,5,6,3], co = [2,0,0,1,1,0,0,2].
    // Position 0 now holds piece cp[0] = 4 (the DFR cubie), twisted co[0] = 2.
    // Slot 0 therefore shows piece-sticker (0 - 2) mod 3 = 1, and sticker 1 of
    // the DFR piece is its F-face (blue) sticker.
    // That sticker's home is CORNER_FACELETS[4][1] = facelet 26 = F face,
    // bottom-right = Speffz K.
    //
    // Sanity: after R the DFR corner lands in URF with its blue sticker facing
    // up, and blue-at-DFR's-F-facelet is exactly K.
    expect(state.cp[0]).toBe(4);
    expect(state.co[0]).toBe(2);
    expect(targetLetter(state, 'C' as SpeffzLetter, 'corner')).toBe('K');
  });

  it('traces edge M to P', () => {
    // M is letter index 12 -> facelet 9*3 + [1,5,7,3][0] = 28, which is
    // EDGE_FACELETS[0][1]: edge position 0 (UR), slot 1 (the R facelet).
    //
    // After R:  ep[0] = 8 (the FR cubie), eo[0] = 0.
    // Slot 1 shows piece-sticker (1 - 0) mod 2 = 1, i.e. the FR piece's
    // secondary (R-face, red) sticker, whose home is EDGE_FACELETS[8][1] =
    // facelet 30 = R face, left edge = Speffz P.
    expect(state.ep[0]).toBe(8);
    expect(state.eo[0]).toBe(0);
    expect(targetLetter(state, 'M' as SpeffzLetter, 'edge')).toBe('P');
  });

  it('leaves the layers R does not touch alone', () => {
    // A = corner ULB (position 2, slot 0) and A = edge UB (position 3, slot 0):
    // neither is in the R layer, so both stay put.
    expect(targetLetter(state, 'A' as SpeffzLetter, 'corner')).toBe('A');
    expect(targetLetter(state, 'A' as SpeffzLetter, 'edge')).toBe('A');
  });
});

// ---------------------------------------------------------------------------
// 2. Solved cube: target === position, everywhere
// ---------------------------------------------------------------------------

describe('targetLetter — solved cube', () => {
  it('is the identity on all 24 letters, corners and edges', () => {
    const state = solvedCube();
    for (const letter of ALL_LETTERS) {
      for (const pieceType of PIECE_TYPES) {
        expect(targetLetter(state, letter, pieceType)).toBe(letter);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Property: 50 seeded scrambles
// ---------------------------------------------------------------------------

describe('targetLetter — over seeded scrambles', () => {
  it('always answers with a Speffz letter, and with the position letter when the piece is home', () => {
    for (let seed = 0; seed < 50; seed++) {
      const scramble = randomScramble(SCRAMBLE_LENGTH, mulberry32(seed));
      const state = scrambleToState(scramble);
      const facelets = stateToFacelets(state);

      for (const letter of ALL_LETTERS) {
        for (const pieceType of PIECE_TYPES) {
          const target = targetLetter(state, letter, pieceType);
          expect(isSpeffzLetter(target)).toBe(true);

          // The sticker sitting there is the target letter's sticker, so the
          // colour on screen must be that letter's home face. This checks the
          // trace against the independent facelet renderer.
          expect(facelets[letterToFacelet(letter, pieceType)]).toBe(letterFace(target));

          // Solved-and-oriented piece in that position => nothing moved.
          const position =
            pieceType === 'corner'
              ? cornerPositionOf(letter)
              : edgePositionOf(letter);
          const home =
            pieceType === 'corner'
              ? state.cp[position] === position && state.co[position] === 0
              : state.ep[position] === position && state.eo[position] === 0;
          if (home) expect(target).toBe(letter);
        }
      }
    }
  });

  it('maps the 24 positions onto the 24 letters without collisions', () => {
    const state = scrambleToState(randomScramble(SCRAMBLE_LENGTH, mulberry32(123)));
    for (const pieceType of PIECE_TYPES) {
      const targets = ALL_LETTERS.map((l) => targetLetter(state, l, pieceType));
      expect(new Set(targets).size).toBe(24);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. The inverse — which position to light up for a wanted answer
// ---------------------------------------------------------------------------

describe('positionShowingTarget', () => {
  it('is the exact inverse of targetLetter, both ways round', () => {
    for (let seed = 0; seed < 50; seed++) {
      const state = scrambleToState(randomScramble(SCRAMBLE_LENGTH, mulberry32(seed)));
      for (const letter of ALL_LETTERS) {
        for (const pieceType of PIECE_TYPES) {
          const position = positionShowingTarget(state, letter, pieceType);
          expect(isSpeffzLetter(position)).toBe(true);
          // Light `position` and the sticker on it belongs at `letter`.
          expect(targetLetter(state, position, pieceType)).toBe(letter);
          // …and going the other way round lands back where it started.
          expect(positionShowingTarget(state, targetLetter(state, letter, pieceType), pieceType))
            .toBe(letter);
        }
      }
    }
  });

  it('collapses onto the letter itself on a solved cube', () => {
    const state = solvedCube();
    for (const letter of ALL_LETTERS) {
      for (const pieceType of PIECE_TYPES) {
        expect(positionShowingTarget(state, letter, pieceType)).toBe(letter);
      }
    }
  });

  it('keeps a target-mode session inside its letter pool', () => {
    // The bug this guards: scheduling by the lit POSITION let a session
    // configured for "S I T P J" ask for all 24 letters. The pool is the set of
    // answers, so every card built from it must be answered by a pool letter.
    const pool: SpeffzLetter[] = ['S', 'I', 'T', 'P', 'J'];
    for (const letter of pool) {
      for (const pieceType of PIECE_TYPES) {
        for (let seed = 0; seed < 20; seed++) {
          const built = buildCardCube({ letter, pieceType }, 'scrambled', 'target', mulberry32(seed));
          const state = scrambleToState(built.scramble!);
          expect(targetLetter(state, built.positionLetter!, pieceType)).toBe(letter);
        }
      }
    }
  });
});

// The position index behind a letter, spelled out here rather than imported so
// the property test does not lean on the same helper as the implementation.
function cornerPositionOf(letter: SpeffzLetter): number {
  const facelet = letterToFacelet(letter, 'corner');
  const table = [
    [8, 27, 20], [6, 18, 11], [0, 9, 38], [2, 36, 29],
    [47, 26, 33], [45, 17, 24], [51, 44, 15], [53, 35, 42],
  ];
  return table.findIndex((slots) => slots.includes(facelet));
}

function edgePositionOf(letter: SpeffzLetter): number {
  const facelet = letterToFacelet(letter, 'edge');
  const table = [
    [5, 28], [7, 19], [3, 10], [1, 37], [50, 34], [46, 25],
    [48, 16], [52, 43], [23, 30], [21, 14], [41, 12], [39, 32],
  ];
  return table.findIndex((slots) => slots.includes(facelet));
}

// ---------------------------------------------------------------------------
// buildCardCube
// ---------------------------------------------------------------------------

describe('buildCardCube', () => {
  const card = { letter: 'K' as SpeffzLetter, pieceType: 'corner' as PieceType };

  it('renders a solved cube and lights the card letter in solved mode', () => {
    const built = buildCardCube(card, 'solved', 'position');
    expect(built.scramble).toBeNull();
    expect(built.positionLetter).toBe('K');
    expect(built.facelets).toEqual(stateToFacelets(solvedCube()));
    // The answer mode is meaningless without a scramble.
    expect(buildCardCube(card, 'solved', 'target').positionLetter).toBe('K');
  });

  it('scrambles per card and still lights the card letter in position mode', () => {
    const built = buildCardCube(card, 'scrambled', 'position', mulberry32(4));
    expect(built.scramble).not.toBeNull();
    expect(built.scramble?.split(' ')).toHaveLength(SCRAMBLE_LENGTH);
    expect(built.positionLetter).toBe('K');
    expect(built.facelets).toEqual(stateToFacelets(scrambleToState(built.scramble!)));
  });

  it('lights the position holding the card letter in target mode', () => {
    // The card letter is the ANSWER in target mode, so the highlight moves —
    // and tracing it must land back on the card letter, never anywhere else.
    const built = buildCardCube(card, 'scrambled', 'target', mulberry32(4));
    const state = scrambleToState(built.scramble!);
    expect(built.positionLetter).toBe(positionShowingTarget(state, 'K', 'corner'));
    expect(targetLetter(state, built.positionLetter!, 'corner')).toBe('K');
  });

  it('draws a fresh scramble every call', () => {
    const scrambles = new Set(
      Array.from({ length: 20 }, () => buildCardCube(card, 'scrambled', 'target').scramble),
    );
    expect(scrambles.size).toBeGreaterThan(15);
  });

  it('is safe with no card (an empty pool)', () => {
    const built = buildCardCube(null, 'scrambled', 'target');
    expect(built.positionLetter).toBeNull();
    expect(built.facelets).toHaveLength(54);
  });

  it('defaults to the original solved drill', () => {
    expect(DEFAULT_CONFIG.cube).toBe('solved');
    expect(DEFAULT_CONFIG.answer).toBe('position');
  });
});
