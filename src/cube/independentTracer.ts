/**
 * =============================================================================
 * INDEPENDENT REFERENCE TRACER — test-only
 * =============================================================================
 *
 * This module is a deliberately *independent* re-implementation of 3BLD blind
 * tracing, written to differentially verify `tracing.ts`. It shares **no**
 * tables, helpers or indexing conventions with `CubeState.ts` / `speffz.ts` /
 * `tracing.ts`:
 *
 *   - Geometry is derived from scratch in 3D. Every facelet is given a
 *     (position, outward-normal) pair from the *documented net layout*, and the
 *     54 facelet indices fall out of that. Nothing is copied.
 *   - Face turns are built as 3D rotations of those (position, normal) pairs,
 *     so this file can scramble a cube entirely on its own and cross-check
 *     `stateToFacelets`.
 *   - Cubies are identified by their **colour sets**, not by cp/co/ep/eo. There
 *     is no piece-permutation array anywhere in this file.
 *   - Speffz letters are re-derived from the written definition ("clockwise
 *     from the top-left sticker of each face, faces in the order U L F R B D").
 *
 * It is imported only by `tracing.verify.test.ts`.
 */

export type Face = 'U' | 'L' | 'F' | 'R' | 'B' | 'D';
export type FaceletArray = Face[];

interface Vec {
  x: number;
  y: number;
  z: number;
}

const v = (x: number, y: number, z: number): Vec => ({ x, y, z });
const add = (a: Vec, b: Vec): Vec => v(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a: Vec, k: number): Vec => v(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y + a.z * b.z;
const key = (a: Vec): string => `${a.x},${a.y},${a.z}`;

// ---------------------------------------------------------------------------
// 1. Facelet geometry, derived from the net description.
// ---------------------------------------------------------------------------
//
// Axes: +x = right (towards R), +y = up (towards U), +z = towards the viewer
// (towards F).
//
// For each face we record the outward normal plus the two screen axes you see
// when you look straight at that face from outside, exactly as the net is
// described:
//
//   U: viewed from above, B at the top   -> screen right = +x, screen up = -z
//   L: viewed from the left, U up, F right -> right = +z, up = +y
//   F: viewed from the front, U up, R right -> right = +x, up = +y
//   R: viewed from the right, U up, B right -> right = -z, up = +y
//   B: viewed from the back, U up, L right  -> right = -x, up = +y
//   D: viewed from below, F at the top, L left -> right = +x, up = +z
//
// Sanity: for every face, right x up == the outward normal (a right-handed
// screen frame seen from outside). This is asserted in the test file.

interface FaceGeom {
  normal: Vec;
  right: Vec;
  up: Vec;
  offset: number;
}

export const FACE_SEQUENCE: readonly Face[] = ['U', 'L', 'F', 'R', 'B', 'D'];

export const FACE_GEOM: Readonly<Record<Face, FaceGeom>> = {
  U: { normal: v(0, 1, 0), right: v(1, 0, 0), up: v(0, 0, -1), offset: 0 },
  L: { normal: v(-1, 0, 0), right: v(0, 0, 1), up: v(0, 1, 0), offset: 9 },
  F: { normal: v(0, 0, 1), right: v(1, 0, 0), up: v(0, 1, 0), offset: 18 },
  R: { normal: v(1, 0, 0), right: v(0, 0, -1), up: v(0, 1, 0), offset: 27 },
  B: { normal: v(0, 0, -1), right: v(-1, 0, 0), up: v(0, 1, 0), offset: 36 },
  D: { normal: v(0, -1, 0), right: v(1, 0, 0), up: v(0, 0, 1), offset: 45 },
};

/** 3D position of each of the 54 facelets (components in {-1,0,1}). */
export const FACELET_POS: Vec[] = new Array(54);
/** Outward normal of each facelet. */
export const FACELET_NORMAL: Vec[] = new Array(54);
/** The face each facelet index lives on (i.e. its colour when solved). */
export const FACELET_FACE: Face[] = new Array(54);

for (const face of FACE_SEQUENCE) {
  const g = FACE_GEOM[face];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const i = g.offset + 3 * r + c;
      // column 0..2 -> -1..+1 along `right`; row 0..2 -> +1..-1 along `up`.
      FACELET_POS[i] = add(g.normal, add(scale(g.right, c - 1), scale(g.up, 1 - r)));
      FACELET_NORMAL[i] = g.normal;
      FACELET_FACE[i] = face;
    }
  }
}

/** (position, normal) -> facelet index. */
const STICKER_INDEX = new Map<string, number>();
for (let i = 0; i < 54; i++) {
  STICKER_INDEX.set(`${key(FACELET_POS[i])}|${key(FACELET_NORMAL[i])}`, i);
}

function stickerIndex(pos: Vec, normal: Vec): number {
  const idx = STICKER_INDEX.get(`${key(pos)}|${key(normal)}`);
  if (idx === undefined) throw new Error(`No facelet at ${key(pos)} facing ${key(normal)}`);
  return idx;
}

// ---------------------------------------------------------------------------
// 2. Cubies, grouped purely by 3D position.
// ---------------------------------------------------------------------------

/** All cubie *locations* that carry >1 sticker, i.e. corners and edges. */
export interface CubieLocation {
  id: number;
  /** Facelet indices belonging to this location. */
  facelets: number[];
  /** 'corner' (3 stickers) or 'edge' (2 stickers). */
  type: 'corner' | 'edge';
  /** Sorted solved colours, e.g. 'BLU' — the identity of the cubie that belongs here. */
  colorKey: string;
}

export const CUBIE_LOCATIONS: CubieLocation[] = [];
/** facelet index -> cubie location id (centres get -1). */
export const CUBIE_OF_FACELET: number[] = new Array(54).fill(-1);

{
  const byPos = new Map<string, number[]>();
  for (let i = 0; i < 54; i++) {
    const k = key(FACELET_POS[i]);
    const list = byPos.get(k);
    if (list) list.push(i);
    else byPos.set(k, [i]);
  }
  // Deterministic ordering: sort by lowest facelet index.
  const groups = [...byPos.values()].filter((g) => g.length > 1);
  groups.sort((a, b) => Math.min(...a) - Math.min(...b));
  for (const facelets of groups) {
    const id = CUBIE_LOCATIONS.length;
    const colorKey = facelets.map((f) => FACELET_FACE[f]).sort().join('');
    CUBIE_LOCATIONS.push({
      id,
      facelets: facelets.slice().sort((a, b) => a - b),
      type: facelets.length === 3 ? 'corner' : 'edge',
      colorKey,
    });
    for (const f of facelets) CUBIE_OF_FACELET[f] = id;
  }
}

/** colour-set key -> the location where that cubie belongs. */
const HOME_BY_COLORS = new Map<string, CubieLocation>();
for (const loc of CUBIE_LOCATIONS) HOME_BY_COLORS.set(loc.colorKey, loc);

// ---------------------------------------------------------------------------
// 3. Face turns as 3D rotations (an entirely self-contained cube engine).
// ---------------------------------------------------------------------------

/**
 * Rotate a vector a quarter turn clockwise as seen from outside face `g`.
 * In screen coordinates (X along `right`, Y along `up`) clockwise is
 * (X, Y) -> (Y, -X); the component along the normal is unchanged.
 */
function rotateClockwise(a: Vec, g: FaceGeom): Vec {
  const X = dot(a, g.right);
  const Y = dot(a, g.up);
  const N = dot(a, g.normal);
  return add(scale(g.right, Y), add(scale(g.up, -X), scale(g.normal, N)));
}

/** Facelet permutation of one clockwise quarter turn: `perm[i]` = where sticker i goes. */
function quarterTurnPermutation(face: Face): number[] {
  const g = FACE_GEOM[face];
  const perm = new Array<number>(54);
  for (let i = 0; i < 54; i++) perm[i] = i;
  for (let i = 0; i < 54; i++) {
    if (dot(FACELET_POS[i], g.normal) !== 1) continue; // not in the turning layer
    perm[i] = stickerIndex(rotateClockwise(FACELET_POS[i], g), rotateClockwise(FACELET_NORMAL[i], g));
  }
  return perm;
}

const QUARTER: Record<Face, number[]> = {
  U: quarterTurnPermutation('U'),
  L: quarterTurnPermutation('L'),
  F: quarterTurnPermutation('F'),
  R: quarterTurnPermutation('R'),
  B: quarterTurnPermutation('B'),
  D: quarterTurnPermutation('D'),
};

function applyPermutation(fl: FaceletArray, perm: number[]): FaceletArray {
  const out = new Array<Face>(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = fl[i];
  return out;
}

/** A solved cube in this module's own facelet representation. */
export function solvedFacelets(): FaceletArray {
  return FACELET_FACE.slice();
}

/**
 * Apply a scramble string using this module's own move engine.
 * Accepts the 18 face moves, whitespace separated.
 */
export function applyScrambleToFacelets(fl: FaceletArray, scramble: string): FaceletArray {
  let cur = fl;
  const tokens = scramble.trim().length === 0 ? [] : scramble.trim().split(/\s+/);
  for (const token of tokens) {
    const face = token[0].toUpperCase() as Face;
    if (!(face in QUARTER)) throw new Error(`bad move ${token}`);
    const suffix = token.slice(1);
    const repeats = suffix === '' ? 1 : suffix === '2' ? 2 : suffix === "'" ? 3 : -1;
    if (repeats < 0) throw new Error(`bad move ${token}`);
    for (let k = 0; k < repeats; k++) cur = applyPermutation(cur, QUARTER[face]);
  }
  return cur;
}

// ---------------------------------------------------------------------------
// 4. Speffz lettering, re-derived from its written definition.
// ---------------------------------------------------------------------------
//
// "Four letters per face, clockwise from the top-left sticker of that face,
//  faces in the order U(A-D) L(E-H) F(I-L) R(M-P) B(Q-T) D(U-X)."
//
// Clockwise from the top-left corner sticker: (row,col) = (0,0) (0,2) (2,2) (2,0).
// Clockwise from the top edge sticker:        (row,col) = (0,1) (1,2) (2,1) (1,0).

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWX';

const CORNER_RC: readonly (readonly [number, number])[] = [[0, 0], [0, 2], [2, 2], [2, 0]];
const EDGE_RC: readonly (readonly [number, number])[] = [[0, 1], [1, 2], [2, 1], [1, 0]];

function buildLetterFacelets(rc: readonly (readonly [number, number])[]): number[] {
  const table: number[] = [];
  for (let f = 0; f < 6; f++) {
    const g = FACE_GEOM[FACE_SEQUENCE[f]];
    for (let k = 0; k < 4; k++) {
      const [r, c] = rc[k];
      table.push(g.offset + 3 * r + c);
    }
  }
  return table;
}

/** letter index 0..23 -> facelet index (corner stickers). */
export const CORNER_LETTER_FACELET = buildLetterFacelets(CORNER_RC);
/** letter index 0..23 -> facelet index (edge stickers). */
export const EDGE_LETTER_FACELET = buildLetterFacelets(EDGE_RC);

const CORNER_FACELET_LETTER = new Map<number, number>();
CORNER_LETTER_FACELET.forEach((f, i) => CORNER_FACELET_LETTER.set(f, i));
const EDGE_FACELET_LETTER = new Map<number, number>();
EDGE_LETTER_FACELET.forEach((f, i) => EDGE_FACELET_LETTER.set(f, i));

export function letterOfFacelet(facelet: number, type: 'corner' | 'edge'): string {
  const map = type === 'corner' ? CORNER_FACELET_LETTER : EDGE_FACELET_LETTER;
  const i = map.get(facelet);
  if (i === undefined) throw new Error(`facelet ${facelet} is not a ${type} sticker`);
  return LETTERS[i];
}

export function faceletOfLetter(letter: string, type: 'corner' | 'edge'): number {
  const i = LETTERS.indexOf(letter);
  if (i < 0) throw new Error(`not a Speffz letter: ${letter}`);
  return (type === 'corner' ? CORNER_LETTER_FACELET : EDGE_LETTER_FACELET)[i];
}

/** Human name of the cubie location a letter sits on, e.g. 'A' -> 'ULB'-ish set. */
export function locationColors(letter: string, type: 'corner' | 'edge'): string {
  const loc = CUBIE_LOCATIONS[CUBIE_OF_FACELET[faceletOfLetter(letter, type)]];
  return loc.colorKey;
}

// ---------------------------------------------------------------------------
// 5. The tracer itself — colour-based, no permutation arrays.
// ---------------------------------------------------------------------------

/**
 * Where does the sticker currently sitting at facelet `i` belong?
 *
 * The colours on the cubie at `i`'s location identify which cubie it is; the
 * colour of sticker `i` itself says which of that cubie's stickers this is; the
 * home facelet is the one on the home location wearing that colour when solved.
 */
export function homeFaceletOf(fl: FaceletArray, i: number): number {
  const loc = CUBIE_LOCATIONS[CUBIE_OF_FACELET[i]];
  if (!loc) throw new Error(`facelet ${i} is a centre`);
  const colorKey = loc.facelets.map((f) => fl[f]).sort().join('');
  const home = HOME_BY_COLORS.get(colorKey);
  if (!home) throw new Error(`no cubie has colours ${colorKey} (illegal state)`);
  const myColor = fl[i];
  const target = home.facelets.find((f) => FACELET_FACE[f] === myColor);
  if (target === undefined) {
    throw new Error(`cubie ${colorKey} has no ${myColor} sticker (illegal state)`);
  }
  return target;
}

function locationIsSolved(fl: FaceletArray, loc: CubieLocation): boolean {
  return loc.facelets.every((f) => fl[f] === FACELET_FACE[f]);
}

export interface IndependentTraceResult {
  targets: string[];
  cycles: { letters: string[]; isBreak: boolean }[];
  cycleBreaks: number;
  solvedPieces: number;
  bufferSolved: boolean;
  bufferTwistedInPlace: boolean;
  parity: boolean;
}

/**
 * Trace a memo straight off the facelets.
 *
 * Conventions (matching standard blind practice):
 *   - start at the buffer sticker, emit the home sticker of whatever is there,
 *     walk there, repeat; stop as soon as the sticker in hand belongs to the
 *     buffer cubie (its own letters are never emitted);
 *   - then, while unsolved unvisited non-buffer cubies remain, break in on the
 *     alphabetically lowest letter among them, emit it, and trace on; that
 *     cycle closes (and emits its closing sticker) when the home sticker lands
 *     back on the break-in location;
 *   - a buffer cubie that is twisted/flipped in place produces no targets.
 */
export function independentTrace(
  fl: FaceletArray,
  type: 'corner' | 'edge',
  buffer: string,
): IndependentTraceResult {
  const bufferFacelet = faceletOfLetter(buffer, type);
  const bufferLoc = CUBIE_LOCATIONS[CUBIE_OF_FACELET[bufferFacelet]];

  const ofType = CUBIE_LOCATIONS.filter((l) => l.type === type);
  const visited = new Set<number>([bufferLoc.id]);

  const targets: string[] = [];
  const cycles: { letters: string[]; isBreak: boolean }[] = [];

  // --- buffer cycle --------------------------------------------------------
  {
    const letters: string[] = [];
    let cur = bufferFacelet;
    for (let guard = 0; guard <= ofType.length + 1; guard++) {
      const home = homeFaceletOf(fl, cur);
      if (CUBIE_OF_FACELET[home] === bufferLoc.id) break;
      letters.push(letterOfFacelet(home, type));
      visited.add(CUBIE_OF_FACELET[home]);
      cur = home;
      if (guard === ofType.length + 1) throw new Error('independent trace did not terminate');
    }
    if (letters.length > 0) {
      cycles.push({ letters, isBreak: false });
      targets.push(...letters);
    }
  }

  // --- cycle breaks --------------------------------------------------------
  for (;;) {
    let breakFacelet = -1;
    let breakLetter = Infinity;
    let breakLoc: CubieLocation | null = null;
    for (const loc of ofType) {
      if (visited.has(loc.id) || locationIsSolved(fl, loc)) continue;
      for (const f of loc.facelets) {
        const li = LETTERS.indexOf(letterOfFacelet(f, type));
        if (li < breakLetter) {
          breakLetter = li;
          breakFacelet = f;
          breakLoc = loc;
        }
      }
    }
    if (!breakLoc) break;

    const letters: string[] = [letterOfFacelet(breakFacelet, type)];
    visited.add(breakLoc.id);
    let cur = breakFacelet;
    for (let guard = 0; guard <= ofType.length + 1; guard++) {
      const home = homeFaceletOf(fl, cur);
      letters.push(letterOfFacelet(home, type));
      visited.add(CUBIE_OF_FACELET[home]);
      if (CUBIE_OF_FACELET[home] === breakLoc.id) break;
      cur = home;
      if (guard === ofType.length + 1) throw new Error('independent trace did not terminate');
    }
    cycles.push({ letters, isBreak: true });
    targets.push(...letters);
  }

  let solvedPieces = 0;
  for (const loc of ofType) if (locationIsSolved(fl, loc)) solvedPieces++;

  // Buffer "home" means the buffer cubie's colours are on the buffer location.
  const bufferColors = bufferLoc.facelets.map((f) => fl[f]).sort().join('');
  const bufferHome = bufferColors === bufferLoc.colorKey;
  const bufferSolved = locationIsSolved(fl, bufferLoc);

  return {
    targets,
    cycles,
    cycleBreaks: cycles.filter((c) => c.isBreak).length,
    solvedPieces,
    bufferSolved,
    bufferTwistedInPlace: bufferHome && !bufferSolved,
    parity: targets.length % 2 === 1,
  };
}

// ---------------------------------------------------------------------------
// 6. Swap execution, also on facelets — used to prove a memo really solves.
// ---------------------------------------------------------------------------

const cross = (a: Vec, b: Vec): Vec =>
  v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/**
 * The facelets of the cubie holding `startFacelet`, listed starting at
 * `startFacelet` and continuing **clockwise as seen from outside the cubie**
 * (for corners; edges just get the two stickers, start first).
 *
 * Clockwise test: stickers with normals n1 then n2 around a cubie at position
 * `p` run clockwise-from-outside exactly when (n1 x n2) . p < 0.
 */
export function stickerSequence(startFacelet: number): number[] {
  const loc = CUBIE_LOCATIONS[CUBIE_OF_FACELET[startFacelet]];
  const others = loc.facelets.filter((f) => f !== startFacelet);
  if (loc.type === 'edge') return [startFacelet, others[0]];
  const p = FACELET_POS[startFacelet];
  const n0 = FACELET_NORMAL[startFacelet];
  const clockwiseNext = others.find((f) => dot(cross(n0, FACELET_NORMAL[f]), p) < 0);
  if (clockwiseNext === undefined) throw new Error('degenerate corner geometry');
  const last = others.find((f) => f !== clockwiseNext)!;
  return [startFacelet, clockwiseNext, last];
}

/**
 * Execute a memo as buffer swaps, on facelets.
 *
 * Target letter T: swap the cubie sitting at the buffer location with the cubie
 * sitting at T's location, rigidly, so the sticker that was showing at the
 * buffer sticker ends up showing at T (and vice versa).
 */
export function executeTargetsOnFacelets(
  fl: FaceletArray,
  targets: string[],
  type: 'corner' | 'edge',
  buffer: string,
): FaceletArray {
  const bufferFacelet = faceletOfLetter(buffer, type);
  const bufSeq = stickerSequence(bufferFacelet);
  let cur = fl.slice();
  for (const t of targets) {
    const tgtFacelet = faceletOfLetter(t, type);
    if (CUBIE_OF_FACELET[tgtFacelet] === CUBIE_OF_FACELET[bufferFacelet]) {
      throw new Error(`target ${t} lies on the buffer cubie`);
    }
    const tgtSeq = stickerSequence(tgtFacelet);
    const next = cur.slice();
    for (let k = 0; k < bufSeq.length; k++) {
      next[tgtSeq[k]] = cur[bufSeq[k]];
      next[bufSeq[k]] = cur[tgtSeq[k]];
    }
    cur = next;
  }
  return cur;
}

/** True when every corner (or every edge) location shows its solved colours. */
export function allPiecesSolved(fl: FaceletArray, type: 'corner' | 'edge'): boolean {
  return CUBIE_LOCATIONS.filter((l) => l.type === type).every((l) => locationIsSolved(fl, l));
}

/** The cubie location id a Speffz letter sits on. */
export function locationIdOfLetter(letter: string, type: 'corner' | 'edge'): number {
  return CUBIE_OF_FACELET[faceletOfLetter(letter, type)];
}

/** Human-readable list of unsolved locations of a type (for failure messages). */
export function unsolvedLocations(fl: FaceletArray, type: 'corner' | 'edge'): number[] {
  return CUBIE_LOCATIONS.filter((l) => l.type === type && !locationIsSolved(fl, l)).map((l) => l.id);
}
