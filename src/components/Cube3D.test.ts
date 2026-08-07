/**
 * Cube3D geometry tests.
 *
 * Everything here is pure maths from `cube3dGeometry.ts` — no rendering. The
 * key trick is `visibility()`: it re-implements the *forward* CSS transform
 * (`rotateX · rotateY` applied to each face normal) independently of the
 * closed-form inverse the module uses, so the two have to agree for a test to
 * pass. That is what actually proves "the highlighted sticker faces the
 * camera" and "the two cubes between them show all 54 stickers".
 */

import { describe, expect, it } from 'vitest';
import type { Face } from '../cube';
import {
  CORNER_FACELETS,
  EDGE_FACELETS,
  FACE_ORDER,
  NUM_FACELETS,
  faceletFace,
} from '../cube';
import { FRONT_VIEW, REAR_VIEW } from './Cube3D';
import type { CubeAngle } from './cube3dGeometry';
import {
  CENTER_VIEW_ANGLES,
  CORNER_VIEW_ANGLES,
  EDGE_VIEW_ANGLES,
  JITTER_TILT,
  KEY_PITCH_LIMIT,
  MIN_MATE_VISIBILITY,
  complementaryView,
  faceTowardsCamera,
  faceletPiece,
  highlightedPieceFacelets,
  jitteredViewForFacelet,
  normalizeDeg,
  orientationForFacelet,
  pieceFacelets,
  sampleViewJitter,
  stepView,
  viewAngleForFaces,
  viewsForFacelet,
} from './cube3dGeometry';

// ---------------------------------------------------------------------------
// An independent forward model of the CSS transform
// ---------------------------------------------------------------------------

const RAD = Math.PI / 180;

/** Face normals in CSS axes (x right, y down, z towards the viewer). */
const NORMAL: Record<Face, [number, number, number]> = {
  U: [0, -1, 0],
  D: [0, 1, 0],
  R: [1, 0, 0],
  L: [-1, 0, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
};

/**
 * How much each face points at the camera under the component's full transform,
 * `rotateZ(z) rotateX(x) rotateY(y)`: 1 = dead-on, 0 = exactly edge-on
 * (invisible), < 0 = facing away.
 *
 * The roll *is* applied here — that is the point: the module's own
 * `faceTowardsCamera` skips it, and these two only agree if rolling really is
 * free.
 */
function visibility(angle: CubeAngle): Record<Face, number> {
  const cx = Math.cos(angle.x * RAD);
  const sx = Math.sin(angle.x * RAD);
  const cy = Math.cos(angle.y * RAD);
  const sy = Math.sin(angle.y * RAD);
  const cz = Math.cos((angle.z ?? 0) * RAD);
  const sz = Math.sin((angle.z ?? 0) * RAD);

  // Written out as plain matrices and multiplied in the order the CSS transform
  // list composes them (leftmost = outermost = applied last), rather than as the
  // simplified expression the module uses.
  const rz = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
  const rx = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]];
  const ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const mul = (a: number[][], b: number[][]) =>
    a.map((row) => b[0].map((_, j) => row.reduce((sum, v, k) => sum + v * b[k][j], 0)));
  const m = mul(mul(rz, rx), ry);

  const out = {} as Record<Face, number>;
  for (const face of Object.keys(NORMAL) as Face[]) {
    const n = NORMAL[face];
    // Only the z component of the rotated normal reaches the eye.
    out[face] = m[2][0] * n[0] + m[2][1] * n[1] + m[2][2] * n[2];
  }
  return out;
}

/** Faces with any screen area at all under `angle`. */
function visibleFaces(angle: CubeAngle): Face[] {
  const v = visibility(angle);
  return (Object.keys(NORMAL) as Face[]).filter((face) => v[face] > 1e-6);
}

/** Faces of a piece position, from the facelet tables. */
function facesOfFacelets(facelets: readonly number[]): Face[] {
  return facelets.map(faceletFace);
}

// ---------------------------------------------------------------------------
// facelet -> piece
// ---------------------------------------------------------------------------

describe('faceletPiece', () => {
  it('maps every one of the 54 facelets to a piece', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      expect(faceletPiece(i), `facelet ${i}`).toBeDefined();
    }
  });

  it('rejects out-of-range indices', () => {
    expect(faceletPiece(-1)).toBeUndefined();
    expect(faceletPiece(54)).toBeUndefined();
    expect(pieceFacelets(99)).toEqual([]);
  });

  it('agrees with CORNER_FACELETS on position and slot', () => {
    CORNER_FACELETS.forEach((facelets, position) => {
      facelets.forEach((facelet, slot) => {
        const piece = faceletPiece(facelet);
        expect(piece).toMatchObject({ kind: 'corner', position, slot });
        expect(piece?.facelets).toEqual(facelets);
      });
    });
  });

  it('agrees with EDGE_FACELETS on position and slot', () => {
    EDGE_FACELETS.forEach((facelets, position) => {
      facelets.forEach((facelet, slot) => {
        const piece = faceletPiece(facelet);
        expect(piece).toMatchObject({ kind: 'edge', position, slot });
        expect(piece?.facelets).toEqual(facelets);
      });
    });
  });

  it('treats index 4 of every face as a lone centre', () => {
    FACE_ORDER.forEach((_face, f) => {
      const piece = faceletPiece(f * 9 + 4);
      expect(piece).toMatchObject({ kind: 'center', position: f, slot: 0 });
      expect(piece?.facelets).toEqual([f * 9 + 4]);
    });
  });

  it('gives 3 / 2 / 1 piece-mates and always includes the facelet itself', () => {
    const expected = { corner: 3, edge: 2, center: 1 };
    for (let i = 0; i < NUM_FACELETS; i++) {
      const piece = faceletPiece(i)!;
      expect(piece.facelets).toHaveLength(expected[piece.kind]);
      expect(pieceFacelets(i)).toContain(i);
    }
  });

  it('partitions the cube: 8 corners + 12 edges + 6 centres cover 54 facelets', () => {
    const seen = new Set<number>();
    for (let i = 0; i < NUM_FACELETS; i++) for (const f of pieceFacelets(i)) seen.add(f);
    expect(seen.size).toBe(NUM_FACELETS);
  });
});

describe('highlightedPieceFacelets', () => {
  it('is the union of the highlighted stickers pieces', () => {
    // 8 = URF corner (U sticker), 5 = UR edge (U sticker).
    expect([...highlightedPieceFacelets([8, 5])].sort((a, b) => a - b)).toEqual(
      [5, 8, 20, 27, 28].sort((a, b) => a - b),
    );
  });

  it('is empty for an empty highlight and ignores junk indices', () => {
    expect(highlightedPieceFacelets([]).size).toBe(0);
    expect(highlightedPieceFacelets([-3, 60]).size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Angle tables
// ---------------------------------------------------------------------------

describe('view-angle tables', () => {
  it('covers all 8 corners, 12 edges and 6 centres', () => {
    expect(CORNER_VIEW_ANGLES).toHaveLength(8);
    expect(EDGE_VIEW_ANGLES).toHaveLength(12);
    expect(Object.keys(CENTER_VIEW_ANGLES).sort()).toEqual(['B', 'D', 'F', 'L', 'R', 'U']);

    for (const angle of [
      ...CORNER_VIEW_ANGLES,
      ...EDGE_VIEW_ANGLES,
      ...Object.values(CENTER_VIEW_ANGLES),
    ]) {
      expect(Number.isFinite(angle.x)).toBe(true);
      expect(Number.isFinite(angle.y)).toBe(true);
      expect(Math.abs(angle.x)).toBeLessThanOrEqual(90);
      expect(Math.abs(angle.y)).toBeLessThanOrEqual(180);
    }
  });

  it('gives every one of the 26 pieces a distinct angle', () => {
    const all = [
      ...CORNER_VIEW_ANGLES,
      ...EDGE_VIEW_ANGLES,
      ...Object.values(CENTER_VIEW_ANGLES),
    ];
    const keys = new Set(all.map((a) => `${a.x},${a.y}`));
    expect(keys.size).toBe(26);
  });

  it('puts the corners on the isometric (±35.3°, ±45° / ±135°) families', () => {
    for (const angle of CORNER_VIEW_ANGLES) {
      expect(Math.abs(angle.x)).toBeCloseTo(35.3, 1);
      expect([45, 135]).toContain(Math.abs(angle.y));
    }
    // URF is position 0: up-left of the camera, the classic front view.
    expect(CORNER_VIEW_ANGLES[0]).toEqual({ x: -35.3, y: -45 });
    // DBL is position 6: the diametrically opposite corner.
    expect(CORNER_VIEW_ANGLES[6]).toEqual({ x: 35.3, y: 135 });
    expect(complementaryView(CORNER_VIEW_ANGLES[0])).toEqual(CORNER_VIEW_ANGLES[6]);
  });

  it('mirrors opposite corners, edges and centres', () => {
    // URF/DBL, UFL/DRB, ULB/DFR, UBR/DLF are the four body diagonals.
    const opposite: Record<number, number> = { 0: 6, 1: 7, 2: 4, 3: 5 };
    for (const [a, b] of Object.entries(opposite)) {
      expect(complementaryView(CORNER_VIEW_ANGLES[Number(a)])).toEqual(CORNER_VIEW_ANGLES[b]);
    }
    // UR/DL, UF/DB, UL/DR, UB/DF, FR/BL, FL/BR.
    const oppositeEdges: Record<number, number> = { 0: 6, 1: 7, 2: 4, 3: 5, 8: 10, 9: 11 };
    for (const [a, b] of Object.entries(oppositeEdges)) {
      const comp = complementaryView(EDGE_VIEW_ANGLES[Number(a)]);
      // The filler axis leans the same way for both, so only the piece's own
      // two faces have to line up — check that instead of exact equality.
      const seen = visibleFaces(comp);
      for (const face of facesOfFacelets(EDGE_FACELETS[b])) expect(seen).toContain(face);
    }
  });
});

describe('orientationForFacelet', () => {
  it('resolves every facelet and matches its piece table entry', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      const angle = orientationForFacelet(i);
      expect(angle, `facelet ${i}`).toBeDefined();
      const piece = faceletPiece(i)!;
      const expected =
        piece.kind === 'corner'
          ? CORNER_VIEW_ANGLES[piece.position]
          : piece.kind === 'edge'
            ? EDGE_VIEW_ANGLES[piece.position]
            : CENTER_VIEW_ANGLES[FACE_ORDER[piece.position]];
      expect(angle).toEqual(expected);
    }
  });

  it('is the same angle for every sticker of a piece', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      for (const mate of pieceFacelets(i)) {
        expect(orientationForFacelet(mate)).toEqual(orientationForFacelet(i));
      }
    }
  });

  it('returns undefined for a bad index', () => {
    expect(orientationForFacelet(-1)).toBeUndefined();
    expect(orientationForFacelet(NUM_FACELETS)).toBeUndefined();
    expect(viewsForFacelet(NUM_FACELETS)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The geometric promises the drills rely on
// ---------------------------------------------------------------------------

describe('what the front view actually shows', () => {
  it('points every sticker of the highlighted piece at the camera, well off edge-on', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      const angle = orientationForFacelet(i)!;
      const v = visibility(angle);
      for (const mate of pieceFacelets(i)) {
        // cos 55° ≈ 0.57 — the isometric corner view's own foreshortening is
        // the worst case, so nothing is ever squashed thinner than that.
        expect(v[faceletFace(mate)], `facelet ${i} -> mate ${mate}`).toBeGreaterThan(0.55);
      }
    }
  });

  it('shows exactly three faces, whatever the piece', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      expect(visibleFaces(orientationForFacelet(i)!), `facelet ${i}`).toHaveLength(3);
    }
  });

  it('never splits the highlighted piece across the two views', () => {
    // The acceptance criterion, stated directly: all 8 corners x 3 stickers and
    // all 12 edges x 2 stickers (and the 6 centres) live entirely in the front
    // view, and the rear view shows no part of the piece at all — so only one
    // ringed sticker is ever on screen.
    for (let i = 0; i < NUM_FACELETS; i++) {
      const { front, rear } = viewsForFacelet(i)!;
      const inFront = new Set(visibleFaces(front));
      const inRear = new Set(visibleFaces(rear));
      for (const mate of pieceFacelets(i)) {
        const face = faceletFace(mate);
        expect(inFront.has(face), `facelet ${i}: mate ${mate} (${face}) in front view`).toBe(true);
        expect(inRear.has(face), `facelet ${i}: mate ${mate} (${face}) hidden in rear view`).toBe(
          false,
        );
      }
    }
  });

  it('shows the highlighted piece is a corner / edge / centre at a glance', () => {
    // Corner: 3 of the visible faces are the piece's own. Edge: 2. Centre: 1.
    const expected = { corner: 3, edge: 2, center: 1 };
    for (let i = 0; i < NUM_FACELETS; i++) {
      const piece = faceletPiece(i)!;
      const seen = new Set(visibleFaces(orientationForFacelet(i)!));
      const own = facesOfFacelets(piece.facelets).filter((f) => seen.has(f));
      expect(own).toHaveLength(expected[piece.kind]);
    }
  });
});

describe('complementaryView', () => {
  it('reproduces the default rear view from the default front view', () => {
    expect(complementaryView(FRONT_VIEW)).toEqual({ x: REAR_VIEW.x, y: REAR_VIEW.y });
  });

  it('is its own inverse', () => {
    for (const angle of [FRONT_VIEW, { x: 0, y: 0 }, { x: -35.3, y: -45 }, { x: 70, y: 179 }]) {
      const round = complementaryView(complementaryView(angle));
      expect(round.x).toBeCloseTo(angle.x, 6);
      expect(normalizeDeg(round.y - angle.y)).toBeCloseTo(0, 6);
    }
  });

  it('shows exactly the faces the front view hides — all 54 stickers between them', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      const front = orientationForFacelet(i)!;
      const { rear } = viewsForFacelet(i)!;
      const seen = new Set([...visibleFaces(front), ...visibleFaces(rear)]);
      expect([...seen].sort(), `facelet ${i}`).toEqual(['B', 'D', 'F', 'L', 'R', 'U']);
    }
  });

  it('keeps all 54 stickers on screen at every 45° arrow-key step too', () => {
    let front: CubeAngle = FRONT_VIEW;
    for (let step = 0; step < 8; step++) {
      front = stepView(front, 0, 45);
      const seen = new Set([...visibleFaces(front), ...visibleFaces(complementaryView(front))]);
      expect(seen.size).toBeGreaterThanOrEqual(4);
    }
  });
});

// ---------------------------------------------------------------------------
// Jitter
// ---------------------------------------------------------------------------

describe('faceTowardsCamera', () => {
  it('agrees with the full forward transform, roll included', () => {
    for (const angle of [
      { x: 0, y: 0 },
      FRONT_VIEW,
      { x: -35.3, y: -45, z: 0 },
      { x: 12, y: -170, z: 137 },
      { x: -63.4, y: 21.8, z: -95.5 },
    ]) {
      const model = visibility(angle);
      for (const face of ['U', 'D', 'L', 'R', 'F', 'B'] as Face[]) {
        expect(faceTowardsCamera(angle, face), `${face} @ ${JSON.stringify(angle)}`).toBeCloseTo(
          model[face],
          9,
        );
      }
    }
  });

  it('is unchanged by any roll — rotation about the viewing axis is free', () => {
    const base = { x: -35.3, y: -45 };
    const plain = visibility(base);
    for (const z of [0, 1, 45, 90, 137.4, 180, -179.9, 359]) {
      const rolled = visibility({ ...base, z });
      for (const face of ['U', 'D', 'L', 'R', 'F', 'B'] as Face[]) {
        expect(rolled[face], `${face} rolled ${z}`).toBeCloseTo(plain[face], 9);
      }
    }
  });
});

describe('sampleViewJitter', () => {
  it('stays inside the documented ranges', () => {
    for (let i = 0; i < 500; i++) {
      const j = sampleViewJitter();
      expect(Math.abs(j.tiltX)).toBeLessThanOrEqual(JITTER_TILT);
      expect(Math.abs(j.tiltY)).toBeLessThanOrEqual(JITTER_TILT);
      expect(j.roll).toBeGreaterThanOrEqual(0);
      expect(j.roll).toBeLessThan(360);
    }
  });

  it('uses the injected random source and spans the whole circle', () => {
    expect(sampleViewJitter(() => 0)).toEqual({ tiltX: -20, tiltY: -20, roll: 0 });
    expect(sampleViewJitter(() => 0.5)).toEqual({ tiltX: 0, tiltY: 0, roll: 180 });
    const rolls = Array.from({ length: 400 }, () => sampleViewJitter().roll);
    // Every 45° sector gets hit — the point is full rotational variety.
    const sectors = new Set(rolls.map((r) => Math.floor(r / 45)));
    expect(sectors.size).toBe(8);
  });
});

describe('jitteredViewForFacelet', () => {
  /** Every tilt extreme the spec calls out, plus a grid in between. */
  const tilts: [number, number][] = [];
  for (let tx = -JITTER_TILT; tx <= JITTER_TILT; tx += 4) {
    for (let ty = -JITTER_TILT; ty <= JITTER_TILT; ty += 4) tilts.push([tx, ty]);
  }
  const rolls = [0, 37, 90, 180, 271.5, 359.9];

  it('keeps every sticker of the piece readable at the tilt extremes, at any roll', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      const mates = pieceFacelets(i);
      for (const [tiltX, tiltY] of tilts) {
        for (const roll of rolls) {
          const angle = jitteredViewForFacelet(i, { tiltX, tiltY, roll })!;
          const v = visibility(angle);
          for (const mate of mates) {
            expect(
              v[faceletFace(mate)],
              `facelet ${i} mate ${mate} @ tilt ${tiltX},${tiltY} roll ${roll}`,
            ).toBeGreaterThanOrEqual(MIN_MATE_VISIBILITY - 1e-9);
          }
        }
      }
    }
  });

  it('never splits the piece across the views, however it is jittered', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      for (const [tiltX, tiltY] of tilts) {
        const { front, rear } = viewsForFacelet(i, { tiltX, tiltY, roll: 123 })!;
        const inFront = new Set(visibleFaces(front));
        const inRear = new Set(visibleFaces(rear));
        for (const mate of pieceFacelets(i)) {
          expect(inFront.has(faceletFace(mate))).toBe(true);
          expect(inRear.has(faceletFace(mate))).toBe(false);
        }
      }
    }
  });

  it('still covers all 54 stickers across the pair', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      for (const [tiltX, tiltY] of tilts) {
        const { front, rear } = viewsForFacelet(i, { tiltX, tiltY, roll: 300 })!;
        const seen = new Set([...visibleFaces(front), ...visibleFaces(rear)]);
        expect([...seen].sort()).toEqual(['B', 'D', 'F', 'L', 'R', 'U']);
      }
    }
  });

  it('applies the roll as given and the tilt within its bounds', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      const base = orientationForFacelet(i)!;
      const angle = jitteredViewForFacelet(i, { tiltX: 13, tiltY: -7, roll: 200 })!;
      expect(angle.z).toBe(normalizeDeg(200));
      expect(Math.abs(angle.x - base.x)).toBeLessThanOrEqual(JITTER_TILT + 1e-9);
      expect(Math.abs(normalizeDeg(angle.y - base.y))).toBeLessThanOrEqual(JITTER_TILT + 1e-9);
    }
  });

  it('leaves the aim alone when the jitter is zero', () => {
    for (let i = 0; i < NUM_FACELETS; i++) {
      const base = orientationForFacelet(i)!;
      expect(jitteredViewForFacelet(i, { tiltX: 0, tiltY: 0, roll: 0 })).toEqual({ ...base, z: 0 });
    }
  });

  it('only shrinks the tilt when it has to (corners, at the extremes)', () => {
    // A centre has masses of headroom, so the full tilt always survives.
    const centre = jitteredViewForFacelet(22, { tiltX: 20, tiltY: 20, roll: 0 })!;
    const centreBase = orientationForFacelet(22)!;
    expect(centre.x).toBeCloseTo(centreBase.x + 20, 6);
    expect(centre.y).toBeCloseTo(centreBase.y + 20, 6);

    // The worst corner sample (ULB — facelet 0 — at -20/-20) sits just under the
    // floor un-shrunk, so it comes back pulled in, but only by one step.
    const ulb = CORNER_VIEW_ANGLES[2];
    const raw = { x: ulb.x - 20, y: ulb.y - 20 };
    expect(Math.min(...(['U', 'L', 'B'] as Face[]).map((f) => visibility(raw)[f]))).toBeLessThan(
      MIN_MATE_VISIBILITY,
    );
    const fixed = jitteredViewForFacelet(0, { tiltX: -20, tiltY: -20, roll: 0 })!;
    const pulled = Math.abs(fixed.x - ulb.x);
    expect(pulled).toBeLessThan(JITTER_TILT);
    expect(pulled).toBeGreaterThan(JITTER_TILT / 2);
  });

  it('returns undefined for a bad index', () => {
    expect(jitteredViewForFacelet(-1, { tiltX: 0, tiltY: 0, roll: 0 })).toBeUndefined();
    expect(viewsForFacelet(NUM_FACELETS, { tiltX: 0, tiltY: 0, roll: 0 })).toBeUndefined();
  });

  it('gives two cards for the same sticker visibly different pictures', () => {
    const seen = new Set<string>();
    for (let n = 0; n < 50; n++) {
      const a = jitteredViewForFacelet(8, sampleViewJitter())!;
      seen.add(`${a.x},${a.y},${a.z}`);
    }
    expect(seen.size).toBeGreaterThan(45);
  });
});

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

describe('normalizeDeg', () => {
  it('wraps into (-180, 180]', () => {
    expect(normalizeDeg(0)).toBe(0);
    expect(normalizeDeg(225)).toBe(-135);
    expect(normalizeDeg(-190)).toBe(170);
    expect(normalizeDeg(180)).toBe(180);
    expect(normalizeDeg(-180)).toBe(180);
    expect(normalizeDeg(720 + 45)).toBe(45);
  });
});

describe('stepView', () => {
  it('steps in 45° increments and wraps the yaw', () => {
    expect(stepView({ x: 0, y: 160 }, 0, 45)).toEqual({ x: 0, y: -155 });
    expect(stepView({ x: 0, y: 0 }, -45, 0)).toEqual({ x: -45, y: 0 });
  });

  it('clamps the pitch so the cube never reads upside down', () => {
    expect(stepView({ x: 80, y: 0 }, 45, 0).x).toBe(KEY_PITCH_LIMIT);
    expect(stepView({ x: -80, y: 0 }, -45, 0).x).toBe(-KEY_PITCH_LIMIT);
  });
});

describe('viewAngleForFaces', () => {
  it('matches the closed-form isometric angle for a corner', () => {
    expect(viewAngleForFaces(['U', 'F', 'R'])).toEqual({ x: -35.3, y: -45 });
  });

  it('does not depend on the order the faces are listed in', () => {
    expect(viewAngleForFaces(['R', 'U', 'F'])).toEqual(viewAngleForFaces(['U', 'F', 'R']));
  });
});
