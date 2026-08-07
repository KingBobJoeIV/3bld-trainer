/**
 * =============================================================================
 * Cube model: conventions
 * =============================================================================
 *
 * COORDINATE / VIEWING CONVENTION
 * -------------------------------
 * The cube is held with U on top, F toward the viewer, R on the right. All
 * "clockwise" statements below mean clockwise *as seen from outside* the cube,
 * looking straight at the face / corner / edge in question.
 *
 *
 * CORNER PIECE & POSITION INDEXING (8 corners)
 * --------------------------------------------
 *   0 = URF   1 = UFL   2 = ULB   3 = UBR
 *   4 = DFR   5 = DLF   6 = DBL   7 = DRB
 *
 * (This is the classic Kociemba ordering.) Each name lists the three faces of
 * that corner **in clockwise order starting from the U or D face**. That
 * ordering also defines the corner's three *slots*:
 *
 *   slot 0 = the U/D facelet, slot 1 = next clockwise, slot 2 = next clockwise.
 *
 * e.g. position 0 (URF) has slot 0 on U, slot 1 on R, slot 2 on F.
 *      position 5 (DLF) has slot 0 on D, slot 1 on L, slot 2 on F.
 *
 * A corner *piece* carries three stickers numbered the same way: sticker 0 is
 * its U/D-coloured sticker, stickers 1 and 2 follow clockwise.
 *
 * CORNER ORIENTATION (`co`)
 * -------------------------
 * `co[p] = o` means the piece at position `p` has been twisted `o` steps
 * **clockwise**: its sticker 0 (the U/D-coloured one) sits in slot `o`.
 * Equivalently:
 *
 *     slot j of position p holds piece-sticker ((j - co[p]) mod 3)
 *
 * So `co === 0` <=> the U/D sticker is on the U or D face.
 *
 *
 * EDGE PIECE & POSITION INDEXING (12 edges)
 * -----------------------------------------
 *   0 = UR   1 = UF   2 = UL   3 = UB
 *   4 = DR   5 = DF   6 = DL   7 = DB
 *   8 = FR   9 = FL  10 = BL  11 = BR
 *
 * Each edge position has two slots:
 *   slot 0 = the "primary" facelet, slot 1 = the "secondary" facelet.
 *
 * The primary facelet is the U or D facelet for the 8 edges of the U/D layers,
 * and the F or B facelet for the 4 E-slice edges (FR, FL, BL, BR). The names
 * above are written primary-face-first, so slot 0 is always the first letter.
 *
 * An edge *piece* likewise has sticker 0 = its primary-coloured sticker
 * (U/D colour, or F/B colour for slice edges) and sticker 1 = the other one.
 *
 * EDGE ORIENTATION (`eo`)
 * -----------------------
 * `eo[p] = 0` means the piece's primary sticker sits in the primary slot;
 * `eo[p] = 1` means it is flipped. Equivalently:
 *
 *     slot j of position p holds piece-sticker ((j - eo[p]) mod 2)
 *
 * This is the standard U/D-F/B convention: U, D, L and R quarter turns never
 * change `eo`; F and B quarter turns flip all four edges they move.
 *
 *
 * FACELET ORDERING (54 stickers)
 * ------------------------------
 * Faces are stored in the order **U, L, F, R, B, D**, nine facelets each,
 * row-major, as seen when looking directly at that face in the standard
 * unfolded-net orientation:
 *
 *   U (0..8)   viewed from above with B at the top:  row 0 is the B row.
 *   L (9..17)  viewed from the left, U up, F to the right.
 *   F (18..26) viewed from the front, U up, R to the right.
 *   R (27..35) viewed from the right, U up, B to the right.
 *   B (36..44) viewed from the back, U up, L to the right.
 *   D (45..53) viewed from below with F at the top: row 0 is the F row,
 *              L on the left (i.e. D unfolded downwards from F).
 *
 * Index 4 of every face is its centre. This ordering is exactly what the
 * Speffz lettering in `speffz.ts` is built on: within each face the corner
 * stickers A/B/C/D-style go 0, 2, 8, 6 and the edge stickers go 1, 5, 7, 3.
 */

import type { CubeState, Face, Facelets, Move } from './types';

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Corner position names, faces listed clockwise starting from U/D (= slot order). */
export const CORNER_SLOT_NAMES = [
  'URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB',
] as const;

/**
 * Conventional human-readable corner names (U/D face first, then F/B, then L/R).
 * Same pieces as `CORNER_SLOT_NAMES`, just spelled the way cubers usually write them.
 */
export const CORNER_NAMES = [
  'UFR', 'UFL', 'UBL', 'UBR', 'DFR', 'DFL', 'DBL', 'DBR',
] as const;

/** Edge position names, primary facelet first (= slot order). */
export const EDGE_NAMES = [
  'UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR',
] as const;

// ---------------------------------------------------------------------------
// Facelet layout
// ---------------------------------------------------------------------------

/** Faces in facelet-array order. */
export const FACE_ORDER: readonly Face[] = ['U', 'L', 'F', 'R', 'B', 'D'];

/** Index of the first facelet of each face. */
export const FACE_OFFSET: Readonly<Record<Face, number>> = {
  U: 0, L: 9, F: 18, R: 27, B: 36, D: 45,
};

/** Total number of facelets. */
export const NUM_FACELETS = 54;

/**
 * Facelet index of every corner slot: `CORNER_FACELETS[position][slot]`.
 * Slots are ordered clockwise starting from the U/D facelet (see header).
 */
export const CORNER_FACELETS: readonly (readonly number[])[] = [
  /* 0 URF */ [8, 27, 20],
  /* 1 UFL */ [6, 18, 11],
  /* 2 ULB */ [0, 9, 38],
  /* 3 UBR */ [2, 36, 29],
  /* 4 DFR */ [47, 26, 33],
  /* 5 DLF */ [45, 17, 24],
  /* 6 DBL */ [51, 44, 15],
  /* 7 DRB */ [53, 35, 42],
];

/**
 * Facelet index of every edge slot: `EDGE_FACELETS[position][slot]`.
 * Slot 0 is the primary (U/D, or F/B for slice edges) facelet.
 */
export const EDGE_FACELETS: readonly (readonly number[])[] = [
  /*  0 UR */ [5, 28],
  /*  1 UF */ [7, 19],
  /*  2 UL */ [3, 10],
  /*  3 UB */ [1, 37],
  /*  4 DR */ [50, 34],
  /*  5 DF */ [46, 25],
  /*  6 DL */ [48, 16],
  /*  7 DB */ [52, 43],
  /*  8 FR */ [23, 30],
  /*  9 FL */ [21, 14],
  /* 10 BL */ [41, 12],
  /* 11 BR */ [39, 32],
];

/** The face a facelet index belongs to. */
export function faceletFace(faceletIndex: number): Face {
  return FACE_ORDER[Math.floor(faceletIndex / 9)];
}

// ---------------------------------------------------------------------------
// Basic state helpers
// ---------------------------------------------------------------------------

/** A freshly solved cube. */
export function solvedCube(): CubeState {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** Deep copy of a cube state. */
export function clone(state: CubeState): CubeState {
  return {
    cp: state.cp.slice(),
    co: state.co.slice(),
    ep: state.ep.slice(),
    eo: state.eo.slice(),
  };
}

/** True when every piece is home and correctly oriented. */
export function isSolved(state: CubeState): boolean {
  for (let i = 0; i < 8; i++) {
    if (state.cp[i] !== i || state.co[i] !== 0) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (state.ep[i] !== i || state.eo[i] !== 0) return false;
  }
  return true;
}

/** Structural equality of two states. */
export function statesEqual(a: CubeState, b: CubeState): boolean {
  for (let i = 0; i < 8; i++) {
    if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------

/**
 * A move is stored exactly like a cube state: it *is* the state you get by
 * applying that move to a solved cube. `cp[p]` is then "which position does the
 * piece now at `p` come from" and `co[p]` is the twist the move imparts.
 *
 * The six clockwise quarter turns below were derived geometrically from the
 * conventions in the header (and cross-checked against the facelet model by
 * `cubestate.test.ts`).
 */
const BASE_MOVES: Readonly<Record<'U' | 'R' | 'F' | 'D' | 'L' | 'B', CubeState>> = {
  // U: seen from above, B -> R -> F -> L -> B.
  U: {
    cp: [3, 0, 1, 2, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // R: seen from the right, U -> B -> D -> F -> U.
  R: {
    cp: [4, 1, 2, 0, 7, 5, 6, 3],
    co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // F: seen from the front, U -> R -> D -> L -> U. Flips its four edges.
  F: {
    cp: [1, 5, 2, 3, 0, 4, 6, 7],
    co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
    eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  // D: seen from below, F -> R -> B -> L -> F.
  D: {
    cp: [0, 1, 2, 3, 5, 6, 7, 4],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // L: seen from the left, U -> F -> D -> B -> U.
  L: {
    cp: [0, 2, 6, 3, 4, 1, 5, 7],
    co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // B: seen from the back, U -> L -> D -> R -> U. Flips its four edges.
  B: {
    cp: [0, 1, 3, 7, 4, 5, 2, 6],
    co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
    eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
};

/**
 * Compose: apply `move` to `state`, returning a new state.
 *
 * Because a move is itself stored as a state, this doubles as the group
 * multiplication used to build the `'` and `2` variants below.
 */
function compose(state: CubeState, move: CubeState): CubeState {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  for (let p = 0; p < 8; p++) {
    const from = move.cp[p];
    cp[p] = state.cp[from];
    co[p] = (state.co[from] + move.co[p]) % 3;
  }
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let p = 0; p < 12; p++) {
    const from = move.ep[p];
    ep[p] = state.ep[from];
    eo[p] = (state.eo[from] + move.eo[p]) % 2;
  }
  return { cp, co, ep, eo };
}

/** All 18 legal moves, in a stable order. */
export const ALL_MOVES: readonly Move[] = [
  'U', "U'", 'U2',
  'D', "D'", 'D2',
  'L', "L'", 'L2',
  'R', "R'", 'R2',
  'F', "F'", 'F2',
  'B', "B'", 'B2',
];

/** Move name -> state table, built once from the six quarter turns. */
const MOVE_TABLE: Record<string, CubeState> = (() => {
  const table: Record<string, CubeState> = {};
  for (const face of ['U', 'D', 'L', 'R', 'F', 'B'] as const) {
    const q = BASE_MOVES[face];
    const double = compose(q, q);
    const inverse = compose(double, q);
    table[face] = q;
    table[`${face}2`] = double;
    table[`${face}'`] = inverse;
  }
  return table;
})();

/** True if `s` is one of the 18 legal move strings. */
export function isMove(s: string): s is Move {
  return Object.prototype.hasOwnProperty.call(MOVE_TABLE, s);
}

/** Apply a single face move, returning a new state. */
export function applyMove(state: CubeState, move: Move | string): CubeState {
  const def = MOVE_TABLE[move];
  if (!def) throw new Error(`Unknown move: "${move}"`);
  return compose(state, def);
}

/**
 * Parse a scramble string into moves.
 *
 * Tolerates arbitrary whitespace, lowercase face letters and the typographic
 * apostrophe (’). Throws on anything that is not one of the 18 face moves.
 */
export function parseMoves(scramble: string): Move[] {
  const normalised = scramble.replace(/[‘’´`]/g, "'").trim();
  if (normalised.length === 0) return [];
  const tokens = normalised.split(/\s+/);
  return tokens.map((raw) => {
    const token = raw.length > 0
      ? raw[0].toUpperCase() + raw.slice(1)
      : raw;
    if (!isMove(token)) throw new Error(`Invalid move in scramble: "${raw}"`);
    return token;
  });
}

/** Apply a whole scramble string (standard notation, space separated). */
export function applyMoves(state: CubeState, moves: string): CubeState {
  let current = state;
  for (const move of parseMoves(moves)) current = applyMove(current, move);
  return current;
}

/** Invert a single move. */
export function invertMove(move: Move): Move {
  if (move.endsWith('2')) return move;
  if (move.endsWith("'")) return move.slice(0, 1) as Move;
  return `${move}'` as Move;
}

/** Invert a scramble string. */
export function invertMoves(moves: string): string {
  return parseMoves(moves).reverse().map(invertMove).join(' ');
}

// ---------------------------------------------------------------------------
// Facelet rendering
// ---------------------------------------------------------------------------

/**
 * Convert a cube state to the 54-facelet representation described in the
 * header. Each entry is the *face colour* of that sticker, expressed as the
 * face whose centre carries that colour.
 */
export function stateToFacelets(state: CubeState): Facelets {
  const facelets = new Array<Face>(NUM_FACELETS);

  // Centres are fixed.
  for (let f = 0; f < 6; f++) facelets[f * 9 + 4] = FACE_ORDER[f];

  for (let p = 0; p < 8; p++) {
    const piece = state.cp[p];
    const o = state.co[p];
    for (let slot = 0; slot < 3; slot++) {
      // Slot `slot` of position `p` shows piece-sticker `(slot - o) mod 3`,
      // whose colour is the face that sticker sits on when the piece is home.
      const sticker = (slot - o + 3) % 3;
      facelets[CORNER_FACELETS[p][slot]] = faceletFace(CORNER_FACELETS[piece][sticker]);
    }
  }

  for (let p = 0; p < 12; p++) {
    const piece = state.ep[p];
    const o = state.eo[p];
    for (let slot = 0; slot < 2; slot++) {
      const sticker = (slot - o + 2) % 2;
      facelets[EDGE_FACELETS[p][slot]] = faceletFace(EDGE_FACELETS[piece][sticker]);
    }
  }

  return facelets;
}
