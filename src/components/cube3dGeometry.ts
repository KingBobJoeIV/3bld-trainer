/**
 * =============================================================================
 * Cube3D geometry — facelet → piece → camera angle
 * =============================================================================
 *
 * Pure maths for `Cube3D.tsx`. No React, no DOM: everything here is a plain
 * function or a table computed once at module load, so it can be unit tested
 * (`Cube3D.test.ts`) without rendering anything.
 *
 * WHY
 * ---
 * Two problems the drills hit in practice:
 *
 *  1. When a sticker is called out, the rest of *its piece* is what identifies
 *    it. `pieceFacelets()` answers "which stickers are on the same physical
 *    piece as this one", so the renderer can keep them at full brightness.
 *  2. On a scrambled cube a piece can straddle the front/rear views.
 *    `orientationForFacelet()` answers "what camera angle points that piece
 *    straight at the viewer", so the front cube can snap to it.
 *
 * COORDINATES
 * -----------
 * CSS 3D axes, as used by the transforms in `Cube3D.tsx`: **x right, y DOWN,
 * z towards the viewer**. Hence the face normals of an un-rotated cube:
 *
 *   U (0,-1, 0)   D (0, 1, 0)
 *   R (1, 0, 0)   L (-1,0, 0)
 *   F (0, 0, 1)   B (0, 0,-1)
 *
 * The cube element is transformed with `rotateX(ax) rotateY(ay)`, i.e. a local
 * vector `p` is drawn at `Rx(ax) · Ry(ay) · p`. To aim a direction `d` at the
 * camera we need `Rx(ax) · Ry(ay) · d = (0,0,1)`, which solves in closed form:
 *
 *     ax = asin(dy)              ay = atan2(-dx, dz)
 *
 * (Check: the U/F/R body diagonal `d = (1,-1,1)/√3` gives `(-35.26°, -45°)` —
 * the familiar isometric corner view, and the family the default `FRONT_VIEW`
 * is a flattened version of.)
 *
 * COMPLEMENTARY VIEW
 * ------------------
 * Feeding `-d` through the same solution gives `(-ax, ay + 180°)`, so the rear
 * cube is always `complementaryView(front)`: it looks at the opposite body
 * diagonal and therefore shows exactly the faces the front cube hides. Applied
 * to `FRONT_VIEW = (-24, -34)` it reproduces `REAR_VIEW = (24, 146)` exactly.
 *
 * FILLER AXES — why every view shows three faces
 * ----------------------------------------------
 * A corner's three faces span all three axes, so aiming at it shows 3 faces in
 * front and 3 in rear: all 54 stickers. An edge only spans two axes and a
 * centre only one, and the uncovered axes would come out exactly edge-on —
 * those faces would be invisible in *both* cubes. So each uncovered axis
 * contributes a small ({@link FILL_WEIGHT}) nudge towards a default face
 * ({@link FILL_FACES}). The result: every angle in these tables shows three
 * faces in front and the other three in rear, with the piece's own stickers
 * always well clear of edge-on.
 */

import type { Face } from '../cube';
import { CORNER_FACELETS, EDGE_FACELETS, FACE_ORDER, NUM_FACELETS, faceletFace } from '../cube';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * A camera angle, in degrees, matching `rotateZ(z) rotateX(x) rotateY(y)`.
 *
 * `z` is a **roll about the viewing axis** — it spins the picture in the screen
 * plane and cannot change which faces point at the camera (see
 * {@link faceTowardsCamera}). Omit it for no roll.
 */
export interface CubeAngle {
  x: number;
  y: number;
  z?: number;
}

/** What a facelet index sits on. */
export type CubePieceKind = 'corner' | 'edge' | 'center';

/** The physical piece a facelet belongs to. */
export interface FaceletPiece {
  kind: CubePieceKind;
  /**
   * Position index of the piece: 0-7 for corners and 0-11 for edges (the
   * `src/cube` orderings), 0-5 for centres (index into `FACE_ORDER`).
   */
  position: number;
  /** Which slot of that piece this facelet is (see `CubeState.ts`). */
  slot: number;
  /** Every facelet on the same physical piece, this one included. */
  facelets: readonly number[];
}

// ---------------------------------------------------------------------------
// Facelet → piece
// ---------------------------------------------------------------------------

const FACELET_PIECE: readonly FaceletPiece[] = (() => {
  const table = new Array<FaceletPiece>(NUM_FACELETS);

  CORNER_FACELETS.forEach((facelets, position) => {
    facelets.forEach((facelet, slot) => {
      table[facelet] = { kind: 'corner', position, slot, facelets };
    });
  });

  EDGE_FACELETS.forEach((facelets, position) => {
    facelets.forEach((facelet, slot) => {
      table[facelet] = { kind: 'edge', position, slot, facelets };
    });
  });

  FACE_ORDER.forEach((_face, position) => {
    const facelet = position * 9 + 4;
    table[facelet] = { kind: 'center', position, slot: 0, facelets: [facelet] };
  });

  return table;
})();

/** The piece a facelet sits on, or `undefined` for an out-of-range index. */
export function faceletPiece(faceletIndex: number): FaceletPiece | undefined {
  return FACELET_PIECE[faceletIndex];
}

/**
 * Every facelet on the same physical piece as `faceletIndex` — 3 for a corner
 * sticker, 2 for an edge sticker, 1 for a centre. Empty for a bad index.
 *
 * This is the "identity cue" set: highlight one sticker and these are the ones
 * that tell you *which* piece it is, so they must never be dimmed away.
 */
export function pieceFacelets(faceletIndex: number): readonly number[] {
  return FACELET_PIECE[faceletIndex]?.facelets ?? [];
}

/**
 * Union of {@link pieceFacelets} over a whole highlight list. Handy straight as
 * the "do not dim" set.
 */
export function highlightedPieceFacelets(highlight: Iterable<number>): Set<number> {
  const out = new Set<number>();
  for (const index of highlight) {
    for (const facelet of pieceFacelets(index)) out.add(facelet);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Piece → camera angle
// ---------------------------------------------------------------------------

type Vec3 = readonly [number, number, number];

/** Outward normal of each face, in the CSS axes described in the header. */
const FACE_NORMAL: Readonly<Record<Face, Vec3>> = {
  U: [0, -1, 0],
  D: [0, 1, 0],
  R: [1, 0, 0],
  L: [-1, 0, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
};

/** Which axis (0 = x, 1 = y, 2 = z) a face lies on. */
const FACE_AXIS: Readonly<Record<Face, 0 | 1 | 2>> = {
  R: 0, L: 0, U: 1, D: 1, F: 2, B: 2,
};

/** The face an *uncovered* axis leans towards, per axis. See the header. */
const FILL_FACES: readonly [Face, Face, Face] = ['R', 'U', 'F'];

/**
 * How hard an uncovered axis leans. Big enough that the filler face keeps a
 * readable slice of screen area, small enough that the piece being pointed at
 * still clearly dominates the view.
 */
const FILL_WEIGHT = 0.4;

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

/** Wrap a angle into (-180, 180]. */
export function normalizeDeg(deg: number): number {
  const wrapped = ((deg + 180) % 360 + 360) % 360 - 180;
  // -180 and 180 are the same rotation; prefer the positive spelling.
  return wrapped === -180 ? 180 : wrapped;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * How squarely `face` points at the camera under `angle`: 1 is dead-on, 0 is
 * exactly edge-on (zero screen area), negative is facing away. It is the z
 * component of the rotated face normal, i.e. the cosine of the foreshortening.
 *
 * The roll (`angle.z`) is deliberately ignored: `rotateZ` spins the whole
 * picture about the viewing axis, which leaves every normal's z component — and
 * therefore every face's visibility — untouched. `Cube3D.test.ts` checks that
 * against a full forward transform that does include the roll.
 */
export function faceTowardsCamera(angle: CubeAngle, face: Face): number {
  const [nx, ny, nz] = FACE_NORMAL[face];
  const cx = Math.cos(angle.x * RAD);
  const sx = Math.sin(angle.x * RAD);
  const cy = Math.cos(angle.y * RAD);
  const sy = Math.sin(angle.y * RAD);
  // rotateY first, then rotateX; only the resulting z component reaches the eye.
  return ny * sx + (-nx * sy + nz * cy) * cx;
}

/**
 * The camera angle that points the piece made of `faces` straight at the
 * viewer. Exported for tests; the tables below are the useful form.
 */
export function viewAngleForFaces(faces: readonly Face[]): CubeAngle {
  let dx = 0;
  let dy = 0;
  let dz = 0;
  const covered = [false, false, false];

  const add = (face: Face, weight: number) => {
    const [nx, ny, nz] = FACE_NORMAL[face];
    dx += nx * weight;
    dy += ny * weight;
    dz += nz * weight;
  };

  for (const face of faces) {
    covered[FACE_AXIS[face]] = true;
    add(face, 1);
  }
  for (let axis = 0; axis < 3; axis++) {
    if (!covered[axis]) add(FILL_FACES[axis], FILL_WEIGHT);
  }

  const length = Math.hypot(dx, dy, dz);
  return {
    x: round1(Math.asin(dy / length) * DEG),
    y: round1(Math.atan2(-dx, dz) * DEG),
  };
}

/** Angle that aims corner position `p` (0-7, `URF UFL ULB UBR DFR DLF DBL DRB`). */
export const CORNER_VIEW_ANGLES: readonly CubeAngle[] = CORNER_FACELETS.map((facelets) =>
  viewAngleForFaces(facelets.map(faceletFace)),
);

/** Angle that aims edge position `p` (0-11, `UR UF UL UB DR DF DL DB FR FL BL BR`). */
export const EDGE_VIEW_ANGLES: readonly CubeAngle[] = EDGE_FACELETS.map((facelets) =>
  viewAngleForFaces(facelets.map(faceletFace)),
);

/** Angle that puts each centre's face towards the viewer, keyed by face. */
export const CENTER_VIEW_ANGLES: Readonly<Record<Face, CubeAngle>> = Object.fromEntries(
  FACE_ORDER.map((face) => [face, viewAngleForFaces([face])]),
) as Record<Face, CubeAngle>;

/**
 * Front-cube angle that shows the piece carrying `faceletIndex` head-on: a
 * corner points its three stickers at the viewer, an edge shows both of its
 * stickers, a centre faces the camera. `undefined` for a bad index.
 */
export function orientationForFacelet(faceletIndex: number): CubeAngle | undefined {
  const piece = FACELET_PIECE[faceletIndex];
  if (!piece) return undefined;
  if (piece.kind === 'corner') return CORNER_VIEW_ANGLES[piece.position];
  if (piece.kind === 'edge') return EDGE_VIEW_ANGLES[piece.position];
  return CENTER_VIEW_ANGLES[FACE_ORDER[piece.position]];
}

/**
 * The rear cube's angle for a given front angle: the same cube seen from the
 * opposite body diagonal (spun 180° about the vertical axis, elevation
 * inverted), so between the two every one of the 54 stickers is on screen.
 *
 * The roll rides along unchanged, so a jittered pair leans the same way on
 * screen; it cannot affect which faces are visible either way.
 */
export function complementaryView(front: CubeAngle): CubeAngle {
  const rear: CubeAngle = { x: -front.x, y: normalizeDeg(front.y + 180) };
  if (front.z !== undefined) rear.z = front.z;
  return rear;
}

// ---------------------------------------------------------------------------
// Jitter — a different-looking picture of the same piece every card
// ---------------------------------------------------------------------------

/**
 * Aiming a piece at the camera is a *closed form*, so the same sticker always
 * produced pixel-identical cards and could be answered from the shape of the
 * image alone. The jitter below breaks that while keeping the piece readable:
 *
 *   - a roll, uniform over the full circle. Free variety: rotation about the
 *     viewing axis provably cannot hide anything.
 *   - a tilt of up to {@link JITTER_TILT}° on each of the two aiming angles,
 *     which *does* foreshorten the piece — so it is shrunk (rarely: see
 *     {@link MIN_MATE_VISIBILITY}) until every sticker of the piece is still
 *     comfortably readable.
 */
export interface ViewJitter {
  /** Degrees added to the aiming pitch, within ±{@link JITTER_TILT}. */
  tiltX: number;
  /** Degrees added to the aiming yaw, within ±{@link JITTER_TILT}. */
  tiltY: number;
  /** Roll about the viewing axis, any angle. */
  roll: number;
}

/** Largest tilt, in degrees, applied to either aiming angle. */
export const JITTER_TILT = 20;

/**
 * The floor a jittered view must leave every sticker of the highlighted piece
 * at (see {@link faceTowardsCamera}) — a quarter of head-on, still an easy
 * read. Un-jittered the worst case is a corner at 0.577; ±20° of tilt can take
 * that to 0.241, so the shrink below engages on ~0.2% of corner samples and
 * never on edges or centres.
 */
export const MIN_MATE_VISIBILITY = 0.25;

/** How much the tilt is scaled back per attempt when it would hide a sticker. */
const TILT_SHRINK = 0.85;

/** Draw a jitter. `random` is injectable so tests can be deterministic. */
export function sampleViewJitter(random: () => number = Math.random): ViewJitter {
  return {
    tiltX: (random() * 2 - 1) * JITTER_TILT,
    tiltY: (random() * 2 - 1) * JITTER_TILT,
    roll: random() * 360,
  };
}

/**
 * {@link orientationForFacelet} with a jitter applied: full roll, plus as much
 * of the requested tilt as keeps every sticker of the piece at or above
 * {@link MIN_MATE_VISIBILITY}. `undefined` for a bad index.
 */
export function jitteredViewForFacelet(
  faceletIndex: number,
  jitter: ViewJitter,
): CubeAngle | undefined {
  const base = orientationForFacelet(faceletIndex);
  const piece = FACELET_PIECE[faceletIndex];
  if (!base || !piece) return undefined;

  const faces = piece.facelets.map(faceletFace);
  const roll = normalizeDeg(jitter.roll);

  for (let scale = 1; scale > 0.02; scale *= TILT_SHRINK) {
    // Round first, then check: the angle that is tested is the one that is used.
    const candidate: CubeAngle = {
      x: round1(base.x + jitter.tiltX * scale),
      y: round1(base.y + jitter.tiltY * scale),
      z: roll,
    };
    if (faces.every((face) => faceTowardsCamera(candidate, face) >= MIN_MATE_VISIBILITY)) {
      return candidate;
    }
  }
  // The un-tilted aim always clears the floor, so this is a real fallback.
  return { x: base.x, y: base.y, z: roll };
}

/**
 * Front + rear angles that show off the piece carrying `faceletIndex`, with an
 * optional {@link ViewJitter} so two cards for the same sticker do not look
 * alike. `undefined` for a bad index, so callers can fall back to the defaults.
 */
export function viewsForFacelet(
  faceletIndex: number,
  jitter?: ViewJitter,
): { front: CubeAngle; rear: CubeAngle } | undefined {
  const front = jitter
    ? jitteredViewForFacelet(faceletIndex, jitter)
    : orientationForFacelet(faceletIndex);
  return front ? { front, rear: complementaryView(front) } : undefined;
}

// ---------------------------------------------------------------------------
// Stepping (keyboard)
// ---------------------------------------------------------------------------

/** Degrees per arrow-key press. */
export const KEY_STEP = 45;

/**
 * Pitch limit for keyboard steps. At ±90° you look straight down the axis;
 * past it the cube reads as upside down.
 */
export const KEY_PITCH_LIMIT = 90;

/** Nudge an angle, clamping the pitch and keeping any roll. Used by the arrow keys. */
export function stepView(angle: CubeAngle, dx: number, dy: number): CubeAngle {
  return {
    ...angle,
    x: Math.max(-KEY_PITCH_LIMIT, Math.min(KEY_PITCH_LIMIT, angle.x + dx)),
    y: normalizeDeg(angle.y + dy),
  };
}
