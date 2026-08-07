import { describe, expect, it } from 'vitest';
import {
  ALL_MOVES,
  CORNER_FACELETS,
  EDGE_FACELETS,
  NUM_FACELETS,
  applyMove,
  applyMoves,
  clone,
  invertMoves,
  isSolved,
  parseMoves,
  solvedCube,
  stateToFacelets,
  statesEqual,
} from './CubeState';
import { mulberry32, randomScramble, scrambleToState } from './scramble';
import type { CubeState, Face } from './types';

const FACES: Face[] = ['U', 'L', 'F', 'R', 'B', 'D'];

describe('solved cube', () => {
  it('is solved', () => {
    expect(isSolved(solvedCube())).toBe(true);
  });

  it('renders 9 facelets of each face colour, centres included', () => {
    const f = stateToFacelets(solvedCube());
    expect(f).toHaveLength(NUM_FACELETS);
    for (let i = 0; i < NUM_FACELETS; i++) {
      expect(f[i]).toBe(FACES[Math.floor(i / 9)]);
    }
  });
});

describe('move identities', () => {
  for (const face of FACES) {
    it(`${face}4 returns to solved`, () => {
      let s = solvedCube();
      for (let i = 0; i < 4; i++) s = applyMove(s, face);
      expect(isSolved(s)).toBe(true);
      // ...and no earlier power is solved (the move genuinely does something).
      let t = solvedCube();
      for (let i = 0; i < 3; i++) {
        t = applyMove(t, face);
        expect(isSolved(t)).toBe(false);
      }
    });

    it(`${face} ${face}' is identity`, () => {
      expect(isSolved(applyMoves(solvedCube(), `${face} ${face}'`))).toBe(true);
    });

    it(`${face}2 ${face}2 is identity`, () => {
      expect(isSolved(applyMoves(solvedCube(), `${face}2 ${face}2`))).toBe(true);
    });

    it(`${face}2 equals ${face} ${face}`, () => {
      expect(
        statesEqual(
          applyMoves(solvedCube(), `${face}2`),
          applyMoves(solvedCube(), `${face} ${face}`),
        ),
      ).toBe(true);
    });

    it(`${face}' equals ${face} ${face} ${face}`, () => {
      expect(
        statesEqual(
          applyMoves(solvedCube(), `${face}'`),
          applyMoves(solvedCube(), `${face} ${face} ${face}`),
        ),
      ).toBe(true);
    });
  }

  it('every move has order dividing 4', () => {
    for (const m of ALL_MOVES) {
      let s = solvedCube();
      for (let i = 0; i < 4; i++) s = applyMove(s, m);
      expect(isSolved(s)).toBe(true);
    }
  });

  it("a scramble followed by its inverse is identity", () => {
    const rng = mulberry32(1234);
    for (let i = 0; i < 20; i++) {
      const scramble = randomScramble(20, rng);
      const s = applyMoves(scrambleToState(scramble), invertMoves(scramble));
      expect(isSolved(s)).toBe(true);
    }
  });

  it('applyMove does not mutate its input', () => {
    const s = solvedCube();
    const before = clone(s);
    applyMove(s, 'R');
    expect(statesEqual(s, before)).toBe(true);
  });
});

describe('scramble parsing', () => {
  it('parses standard notation', () => {
    expect(parseMoves("R U2 F' D B2 L'")).toEqual(['R', 'U2', "F'", 'D', 'B2', "L'"]);
  });

  it('tolerates extra whitespace, lowercase and typographic apostrophes', () => {
    expect(parseMoves("  r   U2\nf’ ")).toEqual(['R', 'U2', "F'"]);
  });

  it('rejects nonsense', () => {
    expect(() => parseMoves('R X2')).toThrow();
    expect(() => parseMoves('Rw')).toThrow();
    expect(() => parseMoves("R3")).toThrow();
  });

  it('parses the empty scramble', () => {
    expect(parseMoves('   ')).toEqual([]);
  });
});

/**
 * Hand-derived facelet expectations after a single R turn.
 *
 * Facelet layout (see CubeState.ts): U = 0..8, L = 9..17, F = 18..26,
 * R = 27..35, B = 36..44, D = 45..53; row-major per face.
 *
 * An R turn moves face colours U -> B, B -> D, D -> F, F -> U, and leaves the
 * R face a solid R (it only rotates in place). Therefore, starting from solved:
 *
 *   - U's right column (U2 = UBR, U5 = UR, U8 = UFR -> facelets 2, 5, 8)
 *     receives the old F stickers, so it becomes 'F'.
 *   - F's right column (facelets 20, 23, 26) receives D, so it becomes 'D'.
 *   - D's right column (D2, D5, D8 -> facelets 47, 50, 53) receives B, so 'B'.
 *   - B's LEFT column (B0 = UBR, B3 = BR, B6 = DBR -> facelets 36, 39, 42;
 *     B is viewed from behind so its left column is the R side) receives U,
 *     so it becomes 'U'.
 *   - L is untouched, and so are U/F/D's left and middle columns.
 */
describe('stateToFacelets: hand-derived check after R', () => {
  const f = stateToFacelets(applyMoves(solvedCube(), 'R'));

  it("U's right column becomes F", () => {
    expect([f[2], f[5], f[8]]).toEqual(['F', 'F', 'F']);
  });

  it("F's right column becomes D", () => {
    expect([f[20], f[23], f[26]]).toEqual(['D', 'D', 'D']);
  });

  it("D's right column becomes B", () => {
    expect([f[47], f[50], f[53]]).toEqual(['B', 'B', 'B']);
  });

  it("B's left column becomes U", () => {
    expect([f[36], f[39], f[42]]).toEqual(['U', 'U', 'U']);
  });

  it('the L face and the R face are untouched', () => {
    for (let i = 9; i < 18; i++) expect(f[i]).toBe('L');
    for (let i = 27; i < 36; i++) expect(f[i]).toBe('R');
  });

  it("U/F/D's left and middle columns are untouched", () => {
    expect([f[0], f[1], f[3], f[4], f[6], f[7]]).toEqual(['U', 'U', 'U', 'U', 'U', 'U']);
    expect([f[18], f[19], f[21], f[22], f[24], f[25]]).toEqual(
      ['F', 'F', 'F', 'F', 'F', 'F'],
    );
    expect([f[45], f[46], f[48], f[49], f[51], f[52]]).toEqual(
      ['D', 'D', 'D', 'D', 'D', 'D'],
    );
  });
});

/**
 * Independent cross-check of the cubie move tables against the facelet model.
 *
 * `newFacelets[i] = oldFacelets[SRC[i]]` for the permutations below, which were
 * derived by hand cubie-by-cubie (not from the tables in CubeState.ts). If the
 * cubie tables and the facelet layout disagree at all, these fail.
 */
function identityPerm(): number[] {
  return Array.from({ length: NUM_FACELETS }, (_, i) => i);
}

/** U: the U face rotates clockwise, and the top rows cycle L <- F <- R <- B <- L. */
const U_SRC = (() => {
  const p = identityPerm();
  // Clockwise rotation of a 3x3 grid: new[r][c] = old[2 - c][r].
  const rot = [6, 3, 0, 7, 4, 1, 8, 5, 2];
  for (let i = 0; i < 9; i++) p[i] = rot[i];
  for (let k = 0; k < 3; k++) {
    p[9 + k] = 18 + k; // L top row <- F top row
    p[18 + k] = 27 + k; // F top row <- R top row
    p[27 + k] = 36 + k; // R top row <- B top row
    p[36 + k] = 9 + k; // B top row <- L top row
  }
  return p;
})();

/** R: the R face rotates clockwise; U/B/D/F columns cycle U -> B -> D -> F -> U. */
const R_SRC = (() => {
  const p = identityPerm();
  const rot = [6, 3, 0, 7, 4, 1, 8, 5, 2];
  for (let i = 0; i < 9; i++) p[27 + i] = 27 + rot[i];
  // U right column (2,5,8) <- F right column (20,23,26)
  p[2] = 20; p[5] = 23; p[8] = 26;
  // F right column <- D right column (47,50,53)
  p[20] = 47; p[23] = 50; p[26] = 53;
  // D right column <- B left column (36,39,42); B is mirrored, and the cubies
  // pair up UBR->DBR, BR->DR, DBR->DFR, i.e. B0->D8, B3->D5, B6->D2.
  p[53] = 36; p[50] = 39; p[47] = 42;
  // B left column <- U right column, with UFR->UBR, UR->BR, UBR->DBR,
  // i.e. U8->B0, U5->B3, U2->B6.
  p[36] = 8; p[39] = 5; p[42] = 2;
  return p;
})();

function permuteFacelets(facelets: Face[], src: number[]): Face[] {
  return src.map((s) => facelets[s]);
}

describe('cubie tables agree with the facelet model', () => {
  const rng = mulberry32(777);
  const states: CubeState[] = [solvedCube()];
  for (let i = 0; i < 25; i++) states.push(scrambleToState(randomScramble(15, rng)));

  it('U matches its hand-derived facelet permutation', () => {
    for (const s of states) {
      expect(stateToFacelets(applyMove(s, 'U'))).toEqual(
        permuteFacelets(stateToFacelets(s), U_SRC),
      );
    }
  });

  it('R matches its hand-derived facelet permutation', () => {
    for (const s of states) {
      expect(stateToFacelets(applyMove(s, 'R'))).toEqual(
        permuteFacelets(stateToFacelets(s), R_SRC),
      );
    }
  });
});

describe('structural invariants of scrambled states', () => {
  const rng = mulberry32(99);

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

  it('random scrambles produce legal states', () => {
    for (let i = 0; i < 200; i++) {
      const s = scrambleToState(randomScramble(20, rng));
      expect(s.co.reduce((a, b) => a + b, 0) % 3).toBe(0);
      expect(s.eo.reduce((a, b) => a + b, 0) % 2).toBe(0);
      expect(permutationParity(s.cp)).toBe(permutationParity(s.ep));
      expect([...s.cp].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect([...s.ep].sort((a, b) => a - b)).toEqual(
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      );
    }
  });

  it('facelets always show nine of each colour, and every cubie is well formed', () => {
    for (let i = 0; i < 50; i++) {
      const f = stateToFacelets(scrambleToState(randomScramble(20, rng)));
      const counts: Record<string, number> = {};
      for (const c of f) counts[c] = (counts[c] ?? 0) + 1;
      for (const face of FACES) expect(counts[face]).toBe(9);

      // Every corner slot triple and edge slot pair has distinct colours, and
      // no cubie shows two colours from an opposite-face pair.
      const opposite: Record<Face, Face> = { U: 'D', D: 'U', L: 'R', R: 'L', F: 'B', B: 'F' };
      for (const slots of CORNER_FACELETS) {
        const colours = slots.map((x) => f[x]);
        expect(new Set(colours).size).toBe(3);
        for (const a of colours) {
          expect(colours.includes(opposite[a])).toBe(false);
        }
      }
      for (const slots of EDGE_FACELETS) {
        const colours = slots.map((x) => f[x]);
        expect(new Set(colours).size).toBe(2);
        expect(colours[1]).not.toBe(opposite[colours[0]]);
      }
    }
  });
});
